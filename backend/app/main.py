"""chessrep API (SPEC §7) and static frontend.

Run:  uvicorn app.main:create_app --factory   (configure with DATA_DIR, APP_PASSWORD_HASH, LICHESS_TOKEN, STATIC_DIR, AUTH_MODE)
"""

from __future__ import annotations

import time
from datetime import datetime, timezone
from typing import Any

import httpx
from fastapi import Depends, FastAPI, Header, HTTPException, Request, Response
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel

from .auth import COOKIE, LoginThrottle, check_password, is_authenticated, make_token, require_auth
from .config import Settings, load_settings
from .db import Database
from .explorer import ExplorerProxy
from .sync_ops import apply_ops, initial_stamps, validate_op

MAX_COURSE_BYTES = 16 * 1024 * 1024


class LoginBody(BaseModel):
    password: str


class PutBody(BaseModel):
    course: dict[str, Any]
    #: Edit time (ms) of the uploaded state; defaults to now.
    ts: float | None = None


class PatchBody(BaseModel):
    ops: list[dict[str, Any]]


class IdeaBody(BaseModel):
    idea: dict[str, Any]


class TrainingBody(BaseModel):
    cards: list[dict[str, Any]]


def merge_cards(current: dict[str, Any], incoming: list[dict[str, Any]]) -> bool:
    """Per card, the later edit (updatedAt) wins; ties go to the incoming card. Mirrors mergeCards in core/srs.ts."""
    changed = False
    for card in incoming:
        key, updated = card.get("key"), card.get("updatedAt")
        if not isinstance(key, str) or not isinstance(updated, str) or not isinstance(card.get("due"), str):
            raise ValueError("card needs key, due and updatedAt")  # noqa: TRY004 -- malformed input is HTTP 400
        mine = current.get(key)
        if mine is None or updated >= mine.get("updatedAt", ""):
            if mine != card:
                changed = True
            current[key] = card
    return changed


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def create_app(settings: Settings | None = None, explorer_client: httpx.AsyncClient | None = None) -> FastAPI:
    settings = settings or load_settings()
    app = FastAPI(title="chessrep", docs_url=None, redoc_url=None, openapi_url=None)
    app.state.settings = settings
    app.state.secret = settings.session_secret()
    db = Database(settings.data_dir / "chessrep.sqlite3")
    explorer = ExplorerProxy(db, settings.lichess_token, explorer_client)
    throttle = LoginThrottle()

    @app.middleware("http")
    async def isolation_headers(request: Request, call_next):
        response: Response = await call_next(request)
        # Cross-origin isolation for multi-threaded Stockfish (SharedArrayBuffer).
        response.headers.setdefault("Cross-Origin-Opener-Policy", "same-origin")
        response.headers.setdefault("Cross-Origin-Embedder-Policy", "require-corp")
        response.headers.setdefault("Cross-Origin-Resource-Policy", "same-origin")
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        return response

    # ---------------------------------------------------------------- auth

    @app.get("/api/health")
    def health() -> dict[str, Any]:
        return {"app": "chessrep", "authMode": settings.auth_mode, "explorer": bool(settings.lichess_token)}

    @app.get("/api/me")
    def me(request: Request) -> dict[str, bool]:
        if not is_authenticated(settings, app.state.secret, request):
            raise HTTPException(status_code=401, detail="login required")
        return {"authenticated": True}

    @app.post("/api/login", status_code=204)
    def login(body: LoginBody, request: Request, response: Response) -> None:
        if settings.auth_mode == "none":
            return
        client = request.client.host if request.client else "?"
        if throttle.blocked(client):
            raise HTTPException(status_code=429, detail="too many attempts, wait a minute")
        if not check_password(settings, body.password):
            throttle.fail(client)
            time.sleep(0.5)
            raise HTTPException(status_code=401, detail="wrong password")
        secure = settings.secure_cookies == "true" or (
            settings.secure_cookies == "auto"
            and (request.url.scheme == "https" or request.headers.get("x-forwarded-proto") == "https")
        )
        response.set_cookie(
            COOKIE,
            make_token(app.state.secret, settings.session_days),
            max_age=settings.session_days * 86400,
            httponly=True,
            samesite="lax",
            secure=secure,
            path="/",
        )

    @app.post("/api/logout", status_code=204)
    def logout(response: Response) -> None:
        response.delete_cookie(COOKIE, path="/")

    # ---------------------------------------------------------------- courses

    @app.get("/api/courses", dependencies=[Depends(require_auth)])
    def list_courses() -> list[dict[str, Any]]:
        return db.list_courses()

    @app.get("/api/courses/{cid}", dependencies=[Depends(require_auth)])
    def get_course(cid: str) -> dict[str, Any]:
        row = db.get(cid)
        if not row or row[3]:
            raise HTTPException(status_code=404, detail="no such course")
        return {"course": row[0], "revision": row[2]}

    @app.put("/api/courses/{cid}", dependencies=[Depends(require_auth)])
    def put_course(cid: str, body: PutBody, request: Request, if_match: str | None = Header(default=None)) -> Any:
        """Create or replace a whole course. With If-Match, only if the revision still matches."""
        if body.course.get("id") != cid or body.course.get("format") != "chessrep":
            raise HTTPException(status_code=400, detail="course id/format mismatch")
        if int(request.headers.get("content-length", "0")) > MAX_COURSE_BYTES:
            raise HTTPException(status_code=413, detail="course too large")
        with db.lock:
            row = db.get(cid)
            revision = row[2] if row else 0
            if if_match is not None and row and not row[3] and str(revision) != if_match.strip('"'):
                return JSONResponse(status_code=409, content={"detail": "revision mismatch", "revision": revision})
            course = dict(body.course)
            course["updatedAt"] = now_iso()
            ts = body.ts if body.ts is not None else time.time() * 1000
            db.save(cid, course, initial_stamps(course, ts), revision + 1)
            return {"course": course, "revision": revision + 1}

    @app.patch("/api/courses/{cid}", dependencies=[Depends(require_auth)])
    def patch_course(cid: str, body: PatchBody) -> dict[str, Any]:
        """Merge fine-grained changes, last-write-wins per position, edge, analysis or setting."""
        try:
            ops = [validate_op(op) for op in body.ops]
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e)) from e
        with db.lock:
            row = db.get(cid)
            if not row or row[3]:
                raise HTTPException(status_code=404, detail="no such course")
            course, stamps, revision, _ = row
            applied = apply_ops(course, ops, stamps)
            if applied:
                course["updatedAt"] = now_iso()
                revision += 1
                db.save(cid, course, stamps, revision)
            return {"course": course, "revision": revision, "applied": applied}

    @app.delete("/api/courses/{cid}", status_code=204, dependencies=[Depends(require_auth)])
    def delete_course(cid: str) -> None:
        with db.lock:
            row = db.get(cid)
            if row and not row[3]:
                # Keep a tombstone so other devices delete it too.
                db.save(cid, {"id": cid, "deleted": True}, {}, row[2] + 1, deleted=True)

    # ---------------------------------------------------------------- idea notes

    @app.get("/api/ideas", dependencies=[Depends(require_auth)])
    def list_ideas() -> list[dict[str, Any]]:
        """All idea notes, tombstones included (so deletions reach every device)."""
        return db.list_ideas()

    @app.put("/api/ideas/{iid}", dependencies=[Depends(require_auth)])
    def put_idea(iid: str, body: IdeaBody) -> dict[str, Any]:
        """Store an idea unless the server has a later edit; returns what the server keeps."""
        idea = body.idea
        if (
            idea.get("id") != iid
            or not isinstance(idea.get("title"), str)
            or not isinstance(idea.get("updatedAt"), str)
        ):
            raise HTTPException(status_code=400, detail="idea needs id, title and updatedAt")
        with db.lock:
            current = db.get_idea(iid)
            if current is None or idea["updatedAt"] >= current.get("updatedAt", ""):
                db.save_idea(idea)
                return idea
            return current

    # ---------------------------------------------------------------- trainer cards

    @app.get("/api/training", dependencies=[Depends(require_auth)])
    def list_training() -> list[dict[str, Any]]:
        return db.list_training()

    @app.get("/api/training/{cid}", dependencies=[Depends(require_auth)])
    def get_training(cid: str) -> dict[str, Any]:
        cards, revision = db.get_training(cid)
        return {"cards": cards, "revision": revision}

    @app.patch("/api/training/{cid}", dependencies=[Depends(require_auth)])
    def patch_training(cid: str, body: TrainingBody) -> dict[str, Any]:
        with db.lock:
            cards, revision = db.get_training(cid)
            try:
                if merge_cards(cards, body.cards):
                    revision += 1
                    db.save_training(cid, cards, revision)
            except ValueError as e:
                raise HTTPException(status_code=400, detail=str(e)) from e
            return {"cards": cards, "revision": revision}

    # ---------------------------------------------------------------- explorer

    @app.get("/api/explorer", dependencies=[Depends(require_auth)])
    async def explorer_proxy(
        fen: str, db: str = "lichess", ratings: str = "1800,2000,2200", speeds: str = "rapid,classical"
    ):
        status, body = await explorer.get("masters" if db == "masters" else "lichess", fen, ratings, speeds)
        return Response(content=body, status_code=status, media_type="application/json")

    @app.api_route("/api/{rest:path}", methods=["GET", "POST", "PUT", "PATCH", "DELETE"])
    def api_not_found(rest: str) -> None:
        raise HTTPException(status_code=404, detail="not found")

    # ---------------------------------------------------------------- frontend

    static = settings.static_dir
    if static and (static / "index.html").exists():
        root = static.resolve()

        @app.get("/{path:path}")
        def spa(path: str) -> FileResponse:
            target = (root / path).resolve()
            if path and target.is_file() and root in target.parents:
                # Hashed build assets never change; everything else revalidates.
                cache = "public, max-age=31536000, immutable" if path.startswith("assets/") else "no-cache"
                return FileResponse(target, headers={"Cache-Control": cache})
            return FileResponse(root / "index.html", headers={"Cache-Control": "no-cache"})

    return app

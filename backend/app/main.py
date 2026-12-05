"""Outpost API (SPEC §7) and static frontend.

Run:  uvicorn app.main:create_app --factory   (configure with DATA_DIR, SIGNUP, LICHESS_TOKEN, STATIC_DIR, ...)
"""

from __future__ import annotations

import time
from datetime import datetime, timezone
from typing import Any

import httpx
from fastapi import Depends, FastAPI, Header, HTTPException, Request, Response
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel
from starlette.middleware.gzip import GZipMiddleware

from .auth import (
    COOKIE,
    LoginThrottle,
    check_new_password,
    check_username,
    make_token,
    require_user,
    session_user,
)
from .config import Settings, load_settings
from .db import Database
from .downloader import GameDownloader
from .explorer import ExplorerProxy
from .passwords import hash_password, verify_password
from .sync_ops import apply_ops, initial_stamps, validate_op

MAX_COURSE_BYTES = 16 * 1024 * 1024
MAX_GAMES_PER_UPLOAD = 20_000
#: Compared against when the username is unknown, so a wrong name takes as long as a wrong password.
DUMMY_HASH = hash_password("not a real password")
SITES = ("lichess", "chesscom", "pgn")


class Credentials(BaseModel):
    username: str
    password: str


class PasswordChange(BaseModel):
    current: str
    new: str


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


class GameAccountBody(BaseModel):
    site: str
    username: str
    addedAt: str | None = None
    #: Only download games played from this time (ms).
    since: float | None = None
    #: Lichess OAuth token ("Log in with Lichess"): kept on the server, never sent back.
    token: str | None = None
    #: PGN accounts: over-the-board games (can be switched later).
    otb: bool | None = None
    #: Someone else's account, downloaded for the opening tree (set when adding it).
    scout: bool | None = None


class GamesBody(BaseModel):
    games: list[dict[str, Any]]


class GameNotesBody(BaseModel):
    notes: dict[str, str]
    updatedAt: str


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


def valid_game(g: dict[str, Any], aid: str) -> bool:
    players = all(isinstance(g.get(s), dict) and isinstance(g[s].get("name"), str) for s in ("white", "black"))
    return (
        isinstance(g.get("id"), str)
        and g.get("accountId") == aid
        and isinstance(g.get("moves"), str)
        and isinstance(g.get("playedAt"), str)
        and g.get("myColor") in ("white", "black")
        and g.get("result") in ("1-0", "0-1", "1/2-1/2")
        and players
    )


def create_app(
    settings: Settings | None = None,
    explorer_client: httpx.AsyncClient | None = None,
    games_client: httpx.Client | None = None,
    background_downloads: bool = True,
) -> FastAPI:
    settings = settings or load_settings()
    app = FastAPI(title="outpost", docs_url=None, redoc_url=None, openapi_url=None)
    app.state.settings = settings
    app.state.secret = settings.session_secret()
    db = Database(settings.db_path)
    app.state.db = db
    explorer = ExplorerProxy(db, settings.lichess_token, explorer_client)
    downloader = GameDownloader(db, games_client, settings.games_sync_hours)
    app.state.downloader = downloader
    if background_downloads:
        downloader.start()
    throttle = LoginThrottle()
    signups = LoginThrottle(limit=settings.signups_per_minute)

    # Compress responses: a big course comes back whole after every synced edit (1.6 MB of
    # JSON for a 6,600-move course, ~200 KB gzipped), and games reach devices 2,000 at a time.
    # `tailscale serve` does not compress, so the app does it itself.
    app.add_middleware(GZipMiddleware, minimum_size=1024, compresslevel=6)

    @app.middleware("http")
    async def isolation_headers(request: Request, call_next):
        response: Response = await call_next(request)
        # Cross-origin isolation for multi-threaded Stockfish (SharedArrayBuffer).
        response.headers.setdefault("Cross-Origin-Opener-Policy", "same-origin")
        response.headers.setdefault("Cross-Origin-Embedder-Policy", "require-corp")
        response.headers.setdefault("Cross-Origin-Resource-Policy", "same-origin")
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        return response

    # ---------------------------------------------------------------- accounts and login

    def signup_open() -> bool:
        return settings.signup == "open" or db.user_count() == 0

    def set_session(request: Request, response: Response, user: dict[str, Any]) -> None:
        secure = settings.secure_cookies == "true" or (
            settings.secure_cookies == "auto"
            and (request.url.scheme == "https" or request.headers.get("x-forwarded-proto") == "https")
        )
        response.set_cookie(
            COOKIE,
            make_token(app.state.secret, user["id"], user["session_version"], settings.session_days),
            max_age=settings.session_days * 86400,
            httponly=True,
            samesite="lax",
            secure=secure,
            path="/",
        )

    def client_of(request: Request) -> str:
        return request.client.host if request.client else "?"

    @app.get("/api/health")
    def health() -> dict[str, Any]:
        return {"app": "outpost", "signup": signup_open(), "explorer": bool(settings.lichess_token)}

    @app.get("/api/me")
    def me(request: Request) -> dict[str, Any]:
        user = session_user(request)
        if not user:
            raise HTTPException(status_code=401, detail="login required")
        return {"id": user["id"], "username": user["username"]}

    @app.post("/api/signup")
    def signup(body: Credentials, request: Request, response: Response) -> dict[str, Any]:
        client = client_of(request)
        if signups.blocked(client):
            raise HTTPException(status_code=429, detail="too many new accounts, wait a minute")
        if not signup_open():
            raise HTTPException(status_code=403, detail="sign-up is closed on this server")
        username = check_username(body.username.strip())
        check_new_password(body.password)
        with db.lock:
            if db.user_by_name(username):
                raise HTTPException(status_code=409, detail="that username is taken")
            signups.fail(client)  # counts every account made
            uid = db.create_user(username, hash_password(body.password))
        user = db.user_by_id(uid)
        assert user
        set_session(request, response, user)
        return {"id": uid, "username": user["username"]}

    @app.post("/api/login")
    def login(body: Credentials, request: Request, response: Response) -> dict[str, Any]:
        client = client_of(request)
        if throttle.blocked(client):
            raise HTTPException(status_code=429, detail="too many attempts, wait a minute")
        user = db.user_by_name(body.username.strip())
        good = verify_password(body.password, user["password_hash"] if user else DUMMY_HASH)
        if not user or not good:
            throttle.fail(client)
            time.sleep(0.5)
            raise HTTPException(status_code=401, detail="wrong username or password")
        set_session(request, response, user)
        return {"id": user["id"], "username": user["username"]}

    @app.post("/api/logout", status_code=204)
    def logout(response: Response) -> None:
        response.delete_cookie(COOKIE, path="/")

    @app.post("/api/account/password")
    def change_password(body: PasswordChange, request: Request, response: Response) -> dict[str, Any]:
        """New password; logs out your other devices (this one stays logged in)."""
        current = session_user(request)
        if not current:
            raise HTTPException(status_code=401, detail="login required")
        if not verify_password(body.current, current["password_hash"]):
            raise HTTPException(status_code=403, detail="current password is wrong")
        db.set_password(current["id"], hash_password(check_new_password(body.new)))
        user = db.user_by_id(current["id"])
        assert user
        set_session(request, response, user)
        return {"id": user["id"], "username": user["username"]}

    # ---------------------------------------------------------------- courses

    @app.get("/api/courses")
    def list_courses(uid: int = Depends(require_user)) -> list[dict[str, Any]]:
        return db.list_courses(uid)

    @app.get("/api/courses/{cid}")
    def get_course(cid: str, uid: int = Depends(require_user)) -> dict[str, Any]:
        row = db.get(uid, cid)
        if not row or row[3]:
            raise HTTPException(status_code=404, detail="no such course")
        return {"course": row[0], "revision": row[2]}

    @app.put("/api/courses/{cid}")
    def put_course(
        cid: str,
        body: PutBody,
        request: Request,
        if_match: str | None = Header(default=None),
        uid: int = Depends(require_user),
    ) -> Any:
        """Create or replace a whole course. With If-Match, only if the revision still matches."""
        if body.course.get("id") != cid or body.course.get("format") != "chessrep":
            raise HTTPException(status_code=400, detail="course id/format mismatch")
        if int(request.headers.get("content-length", "0")) > MAX_COURSE_BYTES:
            raise HTTPException(status_code=413, detail="course too large")
        with db.lock:
            row = db.get(uid, cid)
            revision = row[2] if row else 0
            if if_match is not None and row and not row[3] and str(revision) != if_match.strip('"'):
                return JSONResponse(status_code=409, content={"detail": "revision mismatch", "revision": revision})
            course = dict(body.course)
            course["updatedAt"] = now_iso()
            ts = body.ts if body.ts is not None else time.time() * 1000
            db.save(uid, cid, course, initial_stamps(course, ts), revision + 1)
            return {"course": course, "revision": revision + 1}

    @app.patch("/api/courses/{cid}")
    def patch_course(cid: str, body: PatchBody, uid: int = Depends(require_user)) -> dict[str, Any]:
        """Merge fine-grained changes, last-write-wins per position, edge, analysis or setting."""
        try:
            ops = [validate_op(op) for op in body.ops]
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e)) from e
        with db.lock:
            row = db.get(uid, cid)
            if not row or row[3]:
                raise HTTPException(status_code=404, detail="no such course")
            course, stamps, revision, _ = row
            applied = apply_ops(course, ops, stamps)
            if applied:
                course["updatedAt"] = now_iso()
                revision += 1
                db.save(uid, cid, course, stamps, revision)
            return {"course": course, "revision": revision, "applied": applied}

    @app.delete("/api/courses/{cid}", status_code=204)
    def delete_course(cid: str, uid: int = Depends(require_user)) -> None:
        with db.lock:
            row = db.get(uid, cid)
            if row and not row[3]:
                # Keep a tombstone so other devices delete it too.
                db.save(uid, cid, {"id": cid, "deleted": True}, {}, row[2] + 1, deleted=True)

    # ---------------------------------------------------------------- idea notes

    @app.get("/api/ideas")
    def list_ideas(uid: int = Depends(require_user)) -> list[dict[str, Any]]:
        """All idea notes, tombstones included (so deletions reach every device)."""
        return db.list_ideas(uid)

    @app.put("/api/ideas/{iid}")
    def put_idea(iid: str, body: IdeaBody, uid: int = Depends(require_user)) -> dict[str, Any]:
        """Store an idea unless the server has a later edit; returns what the server keeps."""
        idea = body.idea
        if (
            idea.get("id") != iid
            or not isinstance(idea.get("title"), str)
            or not isinstance(idea.get("updatedAt"), str)
        ):
            raise HTTPException(status_code=400, detail="idea needs id, title and updatedAt")
        with db.lock:
            current = db.get_idea(uid, iid)
            if current is None or idea["updatedAt"] >= current.get("updatedAt", ""):
                db.save_idea(uid, idea)
                return idea
            return current

    # ---------------------------------------------------------------- trainer cards

    @app.get("/api/training")
    def list_training(uid: int = Depends(require_user)) -> list[dict[str, Any]]:
        return db.list_training(uid)

    @app.get("/api/training/{cid}")
    def get_training(cid: str, uid: int = Depends(require_user)) -> dict[str, Any]:
        cards, revision = db.get_training(uid, cid)
        return {"cards": cards, "revision": revision}

    @app.patch("/api/training/{cid}")
    def patch_training(cid: str, body: TrainingBody, uid: int = Depends(require_user)) -> dict[str, Any]:
        with db.lock:
            cards, revision = db.get_training(uid, cid)
            try:
                if merge_cards(cards, body.cards):
                    revision += 1
                    db.save_training(uid, cid, cards, revision)
            except ValueError as e:
                raise HTTPException(status_code=400, detail=str(e)) from e
            return {"cards": cards, "revision": revision}

    # ---------------------------------------------------------------- game accounts and games

    def public_account(uid: int, acc: dict[str, Any]) -> dict[str, Any]:
        out = {k: v for k, v in acc.items() if k != "token"}
        if acc.get("site") == "lichess":
            out["lichessLogin"] = bool(acc.get("token"))
        status = downloader.status(uid, acc["id"])
        if status:
            out["status"] = status
        return out

    def own_account(uid: int, aid: str) -> dict[str, Any]:
        acc = db.get_game_account(uid, aid)
        if not acc:
            raise HTTPException(status_code=404, detail="no such account")
        return acc

    @app.get("/api/game-accounts")
    def list_game_accounts(uid: int = Depends(require_user)) -> list[dict[str, Any]]:
        return [public_account(uid, acc) for _, acc in db.list_game_accounts(uid)]

    @app.put("/api/game-accounts/{aid}")
    def put_game_account(aid: str, body: GameAccountBody, uid: int = Depends(require_user)) -> dict[str, Any]:
        """Add an account (and start downloading its games), or store a new Lichess login for it."""
        username = body.username.strip()
        if body.site not in SITES or not username or len(username) > 64 or len(aid) > 64:
            raise HTTPException(status_code=400, detail="site must be lichess, chesscom or pgn, with a username")
        with db.lock:
            acc = db.get_game_account(uid, aid)
            if acc and (acc["site"] != body.site or acc["username"].lower() != username.lower()):
                raise HTTPException(status_code=400, detail="an account's site and username cannot change")
            if not acc:
                same = [
                    a
                    for _, a in db.list_game_accounts(uid)
                    if a["site"] == body.site and a["username"].lower() == username.lower()
                ]
                if same:
                    raise HTTPException(status_code=409, detail="that account is already added")
                acc = {"id": aid, "site": body.site, "username": username, "gameCount": 0}
                acc["addedAt"] = body.addedAt or now_iso()
                if body.since:
                    acc["since"] = body.since
                if body.scout and body.site != "pgn":
                    acc["scout"] = True
                new = True
            else:
                new = False
            if body.token and body.site == "lichess":
                acc["token"] = body.token
            if body.otb is not None and body.site == "pgn":
                acc["otb"] = body.otb
            db.save_game_account(uid, acc)
        if body.site != "pgn" and (new or body.token):
            downloader.enqueue(uid, aid)
        return public_account(uid, acc)

    @app.delete("/api/game-accounts/{aid}", status_code=204)
    def delete_game_account(aid: str, uid: int = Depends(require_user)) -> None:
        """Removes the account, its games and your notes on them."""
        downloader.cancel(uid, aid)
        db.delete_game_account(uid, aid)
        downloader.progress.pop((uid, aid), None)

    @app.post("/api/game-accounts/{aid}/sync")
    def sync_game_account(aid: str, uid: int = Depends(require_user)) -> dict[str, Any]:
        acc = own_account(uid, aid)
        if acc["site"] != "pgn":
            downloader.enqueue(uid, aid)
        return public_account(uid, acc)

    @app.post("/api/game-accounts/{aid}/cancel")
    def cancel_game_account(aid: str, uid: int = Depends(require_user)) -> dict[str, Any]:
        acc = own_account(uid, aid)
        downloader.cancel(uid, aid)
        return public_account(uid, acc)

    @app.get("/api/games")
    def list_games(after: int = 0, limit: int = 2000, uid: int = Depends(require_user)) -> dict[str, Any]:
        """Games stored after `after` (a cursor from a previous call), oldest first."""
        limit = max(1, min(limit, 5000))
        games, last = db.games_after(uid, after, limit)
        return {"games": games, "next": last, "more": len(games) == limit}

    @app.post("/api/games")
    def upload_games(body: GamesBody, uid: int = Depends(require_user)) -> dict[str, Any]:
        """Games imported from a PGN file, for one of your PGN accounts."""
        if len(body.games) > MAX_GAMES_PER_UPLOAD:
            raise HTTPException(status_code=413, detail="too many games at once")
        aids = {g.get("accountId") for g in body.games}
        for aid in aids:
            if not isinstance(aid, str) or own_account(uid, aid)["site"] != "pgn":
                raise HTTPException(status_code=400, detail="games can only be uploaded to a PGN account")
        if not all(valid_game(g, g["accountId"]) for g in body.games):
            raise HTTPException(status_code=400, detail="malformed game")
        added = db.add_games(uid, body.games)
        with db.lock:
            for aid in aids:
                acc = own_account(uid, aid)
                acc["gameCount"] = db.count_games(uid, aid)
                acc["lastSyncAt"] = now_iso()
                db.save_game_account(uid, acc)
        return {"added": added}

    @app.delete("/api/games/{game_id}", status_code=204)
    def delete_game(game_id: str, uid: int = Depends(require_user)) -> None:
        """Remove one imported or hand-entered (PGN) game; other devices drop it at their next sync."""
        with db.lock:
            aid = db.game_account_of(uid, game_id)
            if aid is None:
                raise HTTPException(status_code=404, detail="no such game")
            acc = own_account(uid, aid)
            if acc["site"] != "pgn":
                raise HTTPException(status_code=400, detail="only imported (PGN) games can be removed")
            db.delete_game(uid, game_id)
            acc["gameCount"] = db.count_games(uid, aid)
            db.save_game_account(uid, acc)

    @app.get("/api/game-notes")
    def list_game_notes(uid: int = Depends(require_user)) -> list[dict[str, Any]]:
        return db.list_game_notes(uid)

    @app.put("/api/game-notes/{game_id}")
    def put_game_notes(game_id: str, body: GameNotesBody, uid: int = Depends(require_user)) -> dict[str, Any]:
        """Your notes on one game's positions; the later edit wins. Returns what the server keeps."""
        entry = {"gameId": game_id, "notes": body.notes, "updatedAt": body.updatedAt}
        with db.lock:
            current = db.get_game_notes(uid, game_id)
            if current is None or body.updatedAt >= current.get("updatedAt", ""):
                db.save_game_notes(uid, entry)
                return entry
            return current

    # ---------------------------------------------------------------- explorer

    @app.get("/api/explorer", dependencies=[Depends(require_user)])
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

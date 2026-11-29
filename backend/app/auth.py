"""User accounts: username + password, a signed httpOnly session cookie.

The cookie holds `user id . session version . expiry . HMAC`. Changing the password bumps
the session version, which ends every other session of that user.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import re
import time

from fastapi import HTTPException, Request

COOKIE = "chessrep_session"
USERNAME = re.compile(r"^[A-Za-z0-9_.-]{2,32}$")
MIN_PASSWORD = 8


def _sign(secret: bytes, payload: str) -> str:
    return base64.urlsafe_b64encode(hmac.new(secret, payload.encode(), hashlib.sha256).digest()).decode().rstrip("=")


def make_token(secret: bytes, uid: int, version: int, days: int) -> str:
    payload = f"{uid}.{version}.{int(time.time()) + days * 86400}"
    return f"{payload}.{_sign(secret, payload)}"


def read_token(secret: bytes, token: str | None) -> tuple[int, int] | None:
    """(user id, session version) of a valid, unexpired token."""
    parts = (token or "").split(".")
    if len(parts) != 4 or not all(p.isdigit() for p in parts[:3]):
        return None
    uid, version, expires, sig = parts
    if not hmac.compare_digest(sig, _sign(secret, f"{uid}.{version}.{expires}")) or int(expires) <= time.time():
        return None
    return int(uid), int(version)


def session_user(request: Request) -> dict | None:
    app = request.app
    found = read_token(app.state.secret, request.cookies.get(COOKIE))
    if not found:
        return None
    user = app.state.db.user_by_id(found[0])
    return user if user and user["session_version"] == found[1] else None


def require_user(request: Request) -> int:
    """FastAPI dependency: the logged-in user's id (401 otherwise)."""
    user = session_user(request)
    if not user:
        raise HTTPException(status_code=401, detail="login required")
    return user["id"]


def check_username(username: str) -> str:
    if not USERNAME.match(username):
        raise HTTPException(status_code=400, detail="username: 2–32 letters, digits, _ . or -")
    return username


def check_new_password(password: str) -> str:
    if len(password) < MIN_PASSWORD:
        raise HTTPException(status_code=400, detail=f"password: at least {MIN_PASSWORD} characters")
    return password


class LoginThrottle:
    """At most `limit` failed attempts per client per minute."""

    def __init__(self, limit: int = 10) -> None:
        self.limit = limit
        self.failures: dict[str, list[float]] = {}

    def blocked(self, client: str) -> bool:
        now = time.time()
        recent = [t for t in self.failures.get(client, []) if now - t < 60]
        self.failures[client] = recent
        return len(recent) >= self.limit

    def fail(self, client: str) -> None:
        self.failures.setdefault(client, []).append(time.time())

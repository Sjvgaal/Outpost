"""Single-user login: a signed, httpOnly session cookie."""

from __future__ import annotations

import base64
import hashlib
import hmac
import time

from fastapi import HTTPException, Request

from .config import Settings
from .passwords import verify_password

COOKIE = "chessrep_session"


def make_token(secret: bytes, days: int) -> str:
    expires = str(int(time.time()) + days * 86400)
    sig = hmac.new(secret, expires.encode(), hashlib.sha256).digest()
    return f"{expires}.{base64.urlsafe_b64encode(sig).decode().rstrip('=')}"


def valid_token(secret: bytes, token: str | None) -> bool:
    if not token or "." not in token:
        return False
    expires, sig = token.split(".", 1)
    good = base64.urlsafe_b64encode(hmac.new(secret, expires.encode(), hashlib.sha256).digest()).decode().rstrip("=")
    return hmac.compare_digest(sig, good) and expires.isdigit() and int(expires) > time.time()


def check_password(settings: Settings, password: str) -> bool:
    if settings.password_hash:
        return verify_password(password, settings.password_hash)
    if settings.password_plain:
        return hmac.compare_digest(password.encode(), settings.password_plain.encode())
    return False


def is_authenticated(settings: Settings, secret: bytes, request: Request) -> bool:
    return settings.auth_mode == "none" or valid_token(secret, request.cookies.get(COOKIE))


def require_auth(request: Request) -> None:
    app = request.app
    if not is_authenticated(app.state.settings, app.state.secret, request):
        raise HTTPException(status_code=401, detail="login required")


class LoginThrottle:
    """At most `limit` failed logins per client per minute."""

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

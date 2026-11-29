"""Configuration from environment variables (SPEC §7)."""

from __future__ import annotations

import os
import secrets
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Settings:
    data_dir: Path
    #: "open": anyone who can reach the app may create an account; "closed": only the
    #: first account (and `python -m app.users add`).
    signup: str
    lichess_token: str | None
    #: Built frontend to serve (frontend/dist). Empty: API only.
    static_dir: Path | None
    #: Mark the session cookie Secure (behind HTTPS). "auto" follows the request scheme / X-Forwarded-Proto.
    secure_cookies: str
    session_days: int
    #: Download new Lichess/Chess.com games for every account this often (0: only on "Sync now").
    games_sync_hours: float = 6.0
    #: New accounts per client address per minute (open sign-up).
    signups_per_minute: int = 5

    @property
    def db_path(self) -> Path:
        return self.data_dir / "chessrep.sqlite3"

    @property
    def secret_file(self) -> Path:
        return self.data_dir / "session-secret"

    def session_secret(self) -> bytes:
        env = os.environ.get("SESSION_SECRET")
        if env:
            return env.encode()
        self.data_dir.mkdir(parents=True, exist_ok=True)
        if not self.secret_file.exists():
            self.secret_file.write_text(secrets.token_hex(32))
            self.secret_file.chmod(0o600)
        return self.secret_file.read_text().strip().encode()


def env_or_file(name: str) -> str | None:
    """NAME, or the contents of the file named by NAME_FILE (Docker secrets; avoids `$` escaping)."""
    value = os.environ.get(name)
    if value:
        return value
    path = os.environ.get(f"{name}_FILE")
    if path and Path(path).exists():
        return Path(path).read_text().strip() or None
    return None


def load_settings() -> Settings:
    static = os.environ.get("STATIC_DIR", "")
    return Settings(
        data_dir=Path(os.environ.get("DATA_DIR", "./data")).resolve(),
        signup=os.environ.get("SIGNUP", "open").lower(),
        lichess_token=env_or_file("LICHESS_TOKEN"),
        static_dir=Path(static).resolve() if static else None,
        secure_cookies=os.environ.get("SECURE_COOKIES", "auto").lower(),
        session_days=int(os.environ.get("SESSION_DAYS", "90")),
        games_sync_hours=float(os.environ.get("GAMES_SYNC_HOURS", "6")),
        signups_per_minute=int(os.environ.get("SIGNUPS_PER_MINUTE", "5")),
    )

"""SQLite storage. Everything a user owns is keyed by (user_id, id): courses (JSON + per-item
stamps + revision), trainer cards, idea notes, game accounts, games and game notes. The
explorer cache is shared.

Schema versions (PRAGMA user_version): 0/1 = single user (phase 3), 2 = user accounts. Data
from a single-user database is kept with user_id 0 and goes to the first account created.
"""

from __future__ import annotations

import json
import sqlite3
import threading
import time
from collections.abc import Iterable
from pathlib import Path
from typing import Any

SCHEMA_VERSION = 2
LEGACY_OWNER = 0

SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  session_version INTEGER NOT NULL DEFAULT 1,
  created_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS courses (
  user_id INTEGER NOT NULL,
  id TEXT NOT NULL,
  json TEXT NOT NULL,
  stamps TEXT NOT NULL DEFAULT '{}',
  revision INTEGER NOT NULL,
  updated_at REAL NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, id)
);
CREATE TABLE IF NOT EXISTS training (
  user_id INTEGER NOT NULL,
  course_id TEXT NOT NULL,
  cards TEXT NOT NULL,
  revision INTEGER NOT NULL,
  PRIMARY KEY (user_id, course_id)
);
CREATE TABLE IF NOT EXISTS ideas (
  user_id INTEGER NOT NULL,
  id TEXT NOT NULL,
  json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, id)
);
CREATE TABLE IF NOT EXISTS game_accounts (
  user_id INTEGER NOT NULL,
  id TEXT NOT NULL,
  json TEXT NOT NULL,
  PRIMARY KEY (user_id, id)
);
CREATE TABLE IF NOT EXISTS games (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  json TEXT NOT NULL,
  UNIQUE (user_id, id)
);
CREATE INDEX IF NOT EXISTS games_by_account ON games (user_id, account_id);
CREATE TABLE IF NOT EXISTS game_notes (
  user_id INTEGER NOT NULL,
  game_id TEXT NOT NULL,
  json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, game_id)
);
CREATE TABLE IF NOT EXISTS explorer_cache (
  key TEXT PRIMARY KEY,
  fetched_at REAL NOT NULL,
  status INTEGER NOT NULL,
  body TEXT NOT NULL
);
"""

#: Single-user tables (schema 0/1) and the columns copied into the per-user tables.
LEGACY_TABLES = {
    "courses": "id, json, stamps, revision, updated_at, deleted",
    "training": "course_id, cards, revision",
    "ideas": "id, json, updated_at",
}
OWNED_TABLES = ("courses", "training", "ideas", "game_accounts", "games", "game_notes")

dumps = lambda v: json.dumps(v, separators=(",", ":"))


class Database:
    def __init__(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        self.conn = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self.conn.execute("PRAGMA journal_mode=WAL")
        #: Serialises writes that read first (request handlers and the game downloader).
        self.lock = threading.RLock()
        self._migrate()

    def _columns(self, table: str) -> set[str]:
        return {r[1] for r in self.conn.execute(f"PRAGMA table_info({table})")}

    def _migrate(self) -> None:
        version = self.conn.execute("PRAGMA user_version").fetchone()[0]
        if version >= SCHEMA_VERSION:
            self.conn.executescript(SCHEMA)
            return
        legacy = [t for t in LEGACY_TABLES if self._columns(t) and "user_id" not in self._columns(t)]
        self.conn.execute("BEGIN")
        try:
            for table in legacy:
                self.conn.execute(f"ALTER TABLE {table} RENAME TO {table}_v1")
            for statement in SCHEMA.split(";"):
                if statement.strip():
                    self.conn.execute(statement)
            for table in legacy:
                cols = LEGACY_TABLES[table]
                self.conn.execute(
                    f"INSERT INTO {table} (user_id, {cols}) SELECT {LEGACY_OWNER}, {cols} FROM {table}_v1"
                )
                self.conn.execute(f"DROP TABLE {table}_v1")
            self.conn.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")
            self.conn.execute("COMMIT")
        except Exception:
            self.conn.execute("ROLLBACK")
            raise

    # -------------------------------------------------------------- users

    def create_user(self, username: str, password_hash: str) -> int:
        """Add a user. The first one also gets the data of a single-user database."""
        with self.lock:
            first = self.user_count() == 0
            cur = self.conn.execute(
                "INSERT INTO users (username, password_hash, created_at) VALUES (?, ?, ?)",
                (username, password_hash, time.time()),
            )
            uid = int(cur.lastrowid or 0)
            if first:
                for table in OWNED_TABLES:
                    self.conn.execute(f"UPDATE {table} SET user_id = ? WHERE user_id = ?", (uid, LEGACY_OWNER))
            return uid

    def user_count(self) -> int:
        return self.conn.execute("SELECT COUNT(*) FROM users").fetchone()[0]

    def user_by_name(self, username: str) -> dict[str, Any] | None:
        row = self.conn.execute(
            "SELECT id, username, password_hash, session_version FROM users WHERE username = ?", (username,)
        ).fetchone()
        return dict(zip(("id", "username", "password_hash", "session_version"), row, strict=True)) if row else None

    def user_by_id(self, uid: int) -> dict[str, Any] | None:
        row = self.conn.execute(
            "SELECT id, username, password_hash, session_version FROM users WHERE id = ?", (uid,)
        ).fetchone()
        return dict(zip(("id", "username", "password_hash", "session_version"), row, strict=True)) if row else None

    def list_users(self) -> list[dict[str, Any]]:
        rows = self.conn.execute("SELECT id, username, created_at FROM users ORDER BY id").fetchall()
        return [{"id": r[0], "username": r[1], "createdAt": r[2]} for r in rows]

    def set_password(self, uid: int, password_hash: str) -> None:
        """New password; every existing session of the user ends."""
        self.conn.execute(
            "UPDATE users SET password_hash = ?, session_version = session_version + 1 WHERE id = ?",
            (password_hash, uid),
        )

    def delete_user(self, uid: int) -> None:
        with self.lock:
            self.conn.execute("BEGIN")
            for table in OWNED_TABLES:
                self.conn.execute(f"DELETE FROM {table} WHERE user_id = ?", (uid,))
            self.conn.execute("DELETE FROM users WHERE id = ?", (uid,))
            self.conn.execute("COMMIT")

    # -------------------------------------------------------------- courses

    def list_courses(self, uid: int) -> list[dict[str, Any]]:
        rows = self.conn.execute(
            "SELECT id, json, revision, updated_at, deleted FROM courses WHERE user_id = ?", (uid,)
        ).fetchall()
        out = []
        for cid, js, rev, updated, deleted in rows:
            entry: dict[str, Any] = {"id": cid, "revision": rev, "updatedAt": updated, "deleted": bool(deleted)}
            if not deleted:
                c = json.loads(js)
                entry.update(title=c.get("title"), side=c.get("side"))
            out.append(entry)
        return out

    def get(self, uid: int, cid: str) -> tuple[dict[str, Any], dict[str, float], int, bool] | None:
        row = self.conn.execute(
            "SELECT json, stamps, revision, deleted FROM courses WHERE user_id = ? AND id = ?", (uid, cid)
        ).fetchone()
        if not row:
            return None
        return json.loads(row[0]), json.loads(row[1]), row[2], bool(row[3])

    def save(
        self,
        uid: int,
        cid: str,
        course: dict[str, Any],
        stamps: dict[str, float],
        revision: int,
        deleted: bool = False,
    ) -> None:
        self.conn.execute(
            "INSERT INTO courses (user_id, id, json, stamps, revision, updated_at, deleted) "
            "VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id, id) DO UPDATE SET json=excluded.json, "
            "stamps=excluded.stamps, revision=excluded.revision, updated_at=excluded.updated_at, "
            "deleted=excluded.deleted",
            (uid, cid, dumps(course), json.dumps(stamps), revision, time.time(), int(deleted)),
        )

    # -------------------------------------------------------------- trainer cards

    def list_training(self, uid: int) -> list[dict[str, Any]]:
        rows = self.conn.execute("SELECT course_id, revision FROM training WHERE user_id = ?", (uid,)).fetchall()
        return [{"courseId": cid, "revision": rev} for cid, rev in rows]

    def get_training(self, uid: int, cid: str) -> tuple[dict[str, Any], int]:
        row = self.conn.execute(
            "SELECT cards, revision FROM training WHERE user_id = ? AND course_id = ?", (uid, cid)
        ).fetchone()
        return (json.loads(row[0]), row[1]) if row else ({}, 0)

    def save_training(self, uid: int, cid: str, cards: dict[str, Any], revision: int) -> None:
        self.conn.execute(
            "INSERT OR REPLACE INTO training (user_id, course_id, cards, revision) VALUES (?, ?, ?, ?)",
            (uid, cid, dumps(cards), revision),
        )

    # -------------------------------------------------------------- idea notes

    def list_ideas(self, uid: int) -> list[dict[str, Any]]:
        rows = self.conn.execute("SELECT json FROM ideas WHERE user_id = ? ORDER BY id", (uid,)).fetchall()
        return [json.loads(r[0]) for r in rows]

    def get_idea(self, uid: int, iid: str) -> dict[str, Any] | None:
        row = self.conn.execute("SELECT json FROM ideas WHERE user_id = ? AND id = ?", (uid, iid)).fetchone()
        return json.loads(row[0]) if row else None

    def save_idea(self, uid: int, idea: dict[str, Any]) -> None:
        self.conn.execute(
            "INSERT OR REPLACE INTO ideas (user_id, id, json, updated_at) VALUES (?, ?, ?, ?)",
            (uid, idea["id"], dumps(idea), idea["updatedAt"]),
        )

    # -------------------------------------------------------------- game accounts and games

    def list_game_accounts(self, uid: int | None = None) -> list[tuple[int, dict[str, Any]]]:
        """(user id, account) pairs: one user's, or everybody's (for the periodic download)."""
        if uid is None:
            rows = self.conn.execute("SELECT user_id, json FROM game_accounts").fetchall()
        else:
            rows = self.conn.execute("SELECT user_id, json FROM game_accounts WHERE user_id = ?", (uid,)).fetchall()
        accounts = [(r[0], json.loads(r[1])) for r in rows]
        return sorted(accounts, key=lambda a: a[1].get("addedAt", ""))

    def get_game_account(self, uid: int, aid: str) -> dict[str, Any] | None:
        row = self.conn.execute("SELECT json FROM game_accounts WHERE user_id = ? AND id = ?", (uid, aid)).fetchone()
        return json.loads(row[0]) if row else None

    def save_game_account(self, uid: int, account: dict[str, Any]) -> None:
        self.conn.execute(
            "INSERT OR REPLACE INTO game_accounts (user_id, id, json) VALUES (?, ?, ?)",
            (uid, account["id"], dumps(account)),
        )

    def delete_game_account(self, uid: int, aid: str) -> None:
        """The account, its games and your notes on them."""
        with self.lock:
            self.conn.execute("BEGIN")
            self.conn.execute(
                "DELETE FROM game_notes WHERE user_id = ? AND game_id IN "
                "(SELECT id FROM games WHERE user_id = ? AND account_id = ?)",
                (uid, uid, aid),
            )
            self.conn.execute("DELETE FROM games WHERE user_id = ? AND account_id = ?", (uid, aid))
            self.conn.execute("DELETE FROM game_accounts WHERE user_id = ? AND id = ?", (uid, aid))
            self.conn.execute("COMMIT")

    def add_games(self, uid: int, games: Iterable[dict[str, Any]]) -> int:
        """Store games not stored yet (games never change). Returns how many were new."""
        rows = [(uid, g["id"], g["accountId"], dumps(g)) for g in games]
        if not rows:
            return 0
        with self.lock:
            self.conn.execute("BEGIN")
            # A game removed before (a tombstone) may come back, e.g. imported again.
            self.conn.executemany(
                "DELETE FROM games WHERE user_id = ? AND id = ? AND account_id = ''", [(uid, r[1]) for r in rows]
            )
            before = self.conn.total_changes
            self.conn.executemany(
                "INSERT OR IGNORE INTO games (user_id, id, account_id, json) VALUES (?, ?, ?, ?)", rows
            )
            self.conn.execute("COMMIT")
            return self.conn.total_changes - before

    def game_account_of(self, uid: int, game_id: str) -> str | None:
        """The account a stored game belongs to (None if unknown or removed)."""
        row = self.conn.execute(
            "SELECT account_id FROM games WHERE user_id = ? AND id = ? AND account_id != ''", (uid, game_id)
        ).fetchone()
        return row[0] if row else None

    def delete_game(self, uid: int, game_id: str) -> None:
        """Replace the game by a tombstone (no account, a new sequence number), so devices
        that sync with a cursor learn it is gone."""
        with self.lock:
            self.conn.execute("BEGIN")
            self.conn.execute("DELETE FROM games WHERE user_id = ? AND id = ?", (uid, game_id))
            self.conn.execute(
                "INSERT INTO games (user_id, id, account_id, json) VALUES (?, ?, '', ?)",
                (uid, game_id, dumps({"id": game_id, "deleted": True})),
            )
            self.conn.execute("COMMIT")

    def count_games(self, uid: int, aid: str) -> int:
        return self.conn.execute(
            "SELECT COUNT(*) FROM games WHERE user_id = ? AND account_id = ?", (uid, aid)
        ).fetchone()[0]

    def games_after(self, uid: int, after: int, limit: int) -> tuple[list[dict[str, Any]], int]:
        """Games stored after sequence number `after`, oldest first, and the last sequence number sent."""
        rows = self.conn.execute(
            "SELECT seq, json FROM games WHERE user_id = ? AND seq > ? ORDER BY seq LIMIT ?", (uid, after, limit)
        ).fetchall()
        return [json.loads(r[1]) for r in rows], (rows[-1][0] if rows else after)

    # -------------------------------------------------------------- game notes

    def list_game_notes(self, uid: int) -> list[dict[str, Any]]:
        rows = self.conn.execute("SELECT json FROM game_notes WHERE user_id = ?", (uid,)).fetchall()
        return [json.loads(r[0]) for r in rows]

    def get_game_notes(self, uid: int, game_id: str) -> dict[str, Any] | None:
        row = self.conn.execute(
            "SELECT json FROM game_notes WHERE user_id = ? AND game_id = ?", (uid, game_id)
        ).fetchone()
        return json.loads(row[0]) if row else None

    def save_game_notes(self, uid: int, entry: dict[str, Any]) -> None:
        self.conn.execute(
            "INSERT OR REPLACE INTO game_notes (user_id, game_id, json, updated_at) VALUES (?, ?, ?, ?)",
            (uid, entry["gameId"], dumps(entry), entry["updatedAt"]),
        )

    # -------------------------------------------------------------- explorer cache (shared)

    def cache_get(self, key: str) -> tuple[float, int, str] | None:
        row = self.conn.execute("SELECT fetched_at, status, body FROM explorer_cache WHERE key = ?", (key,)).fetchone()
        return (row[0], row[1], row[2]) if row else None

    def cache_put(self, key: str, status: int, body: str) -> None:
        self.conn.execute(
            "INSERT OR REPLACE INTO explorer_cache (key, fetched_at, status, body) VALUES (?, ?, ?, ?)",
            (key, time.time(), status, body),
        )

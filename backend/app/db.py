"""SQLite storage: courses (JSON + per-item stamps + revision) and the explorer cache."""

from __future__ import annotations

import json
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any

SCHEMA = """
CREATE TABLE IF NOT EXISTS courses (
  id TEXT PRIMARY KEY,
  json TEXT NOT NULL,
  stamps TEXT NOT NULL DEFAULT '{}',
  revision INTEGER NOT NULL,
  updated_at REAL NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS training (
  course_id TEXT PRIMARY KEY,
  cards TEXT NOT NULL,
  revision INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS ideas (
  id TEXT PRIMARY KEY,
  json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS explorer_cache (
  key TEXT PRIMARY KEY,
  fetched_at REAL NOT NULL,
  status INTEGER NOT NULL,
  body TEXT NOT NULL
);
"""


class Database:
    def __init__(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        self.conn = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self.conn.execute("PRAGMA journal_mode=WAL")
        self.conn.executescript(SCHEMA)
        self.lock = threading.Lock()

    # -------------------------------------------------------------- courses

    def list_courses(self) -> list[dict[str, Any]]:
        rows = self.conn.execute("SELECT id, json, revision, updated_at, deleted FROM courses").fetchall()
        out = []
        for cid, js, rev, updated, deleted in rows:
            entry: dict[str, Any] = {"id": cid, "revision": rev, "updatedAt": updated, "deleted": bool(deleted)}
            if not deleted:
                c = json.loads(js)
                entry.update(title=c.get("title"), side=c.get("side"))
            out.append(entry)
        return out

    def get(self, cid: str) -> tuple[dict[str, Any], dict[str, float], int, bool] | None:
        row = self.conn.execute("SELECT json, stamps, revision, deleted FROM courses WHERE id = ?", (cid,)).fetchone()
        if not row:
            return None
        return json.loads(row[0]), json.loads(row[1]), row[2], bool(row[3])

    def save(
        self, cid: str, course: dict[str, Any], stamps: dict[str, float], revision: int, deleted: bool = False
    ) -> None:
        self.conn.execute(
            "INSERT INTO courses (id, json, stamps, revision, updated_at, deleted) VALUES (?, ?, ?, ?, ?, ?) "
            "ON CONFLICT(id) DO UPDATE SET json=excluded.json, stamps=excluded.stamps, revision=excluded.revision, "
            "updated_at=excluded.updated_at, deleted=excluded.deleted",
            (cid, json.dumps(course, separators=(",", ":")), json.dumps(stamps), revision, time.time(), int(deleted)),
        )

    # -------------------------------------------------------------- trainer cards

    def list_training(self) -> list[dict[str, Any]]:
        rows = self.conn.execute("SELECT course_id, revision FROM training").fetchall()
        return [{"courseId": cid, "revision": rev} for cid, rev in rows]

    def get_training(self, cid: str) -> tuple[dict[str, Any], int]:
        row = self.conn.execute("SELECT cards, revision FROM training WHERE course_id = ?", (cid,)).fetchone()
        return (json.loads(row[0]), row[1]) if row else ({}, 0)

    def save_training(self, cid: str, cards: dict[str, Any], revision: int) -> None:
        self.conn.execute(
            "INSERT OR REPLACE INTO training (course_id, cards, revision) VALUES (?, ?, ?)",
            (cid, json.dumps(cards, separators=(",", ":")), revision),
        )

    # -------------------------------------------------------------- idea notes

    def list_ideas(self) -> list[dict[str, Any]]:
        return [json.loads(r[0]) for r in self.conn.execute("SELECT json FROM ideas ORDER BY id").fetchall()]

    def get_idea(self, iid: str) -> dict[str, Any] | None:
        row = self.conn.execute("SELECT json FROM ideas WHERE id = ?", (iid,)).fetchone()
        return json.loads(row[0]) if row else None

    def save_idea(self, idea: dict[str, Any]) -> None:
        self.conn.execute(
            "INSERT OR REPLACE INTO ideas (id, json, updated_at) VALUES (?, ?, ?)",
            (idea["id"], json.dumps(idea, separators=(",", ":")), idea["updatedAt"]),
        )

    # -------------------------------------------------------------- explorer cache

    def cache_get(self, key: str) -> tuple[float, int, str] | None:
        row = self.conn.execute("SELECT fetched_at, status, body FROM explorer_cache WHERE key = ?", (key,)).fetchone()
        return (row[0], row[1], row[2]) if row else None

    def cache_put(self, key: str, status: int, body: str) -> None:
        self.conn.execute(
            "INSERT OR REPLACE INTO explorer_cache (key, fetched_at, status, body) VALUES (?, ?, ?, ?)",
            (key, time.time(), status, body),
        )

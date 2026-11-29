"""Downloads your Lichess and Chess.com games on the server, for every user.

One worker thread, one request at a time for all users together (API etiquette); a full
minute's pause after HTTP 429. Lichess streams NDJSON oldest-first from the newest game
already stored, so an interrupted download resumes; Chess.com serves monthly archives, of
which finished months are fetched once. Every `interval_hours` all accounts are refreshed.
Mirrors frontend/src/games/sync.svelte.ts (used when there is no server).
"""

from __future__ import annotations

import json
import logging
import threading
import time
from collections.abc import Callable
from datetime import datetime, timezone
from typing import Any
from urllib.parse import quote, urlencode

import httpx

from .db import Database
from .games import from_chesscom, from_lichess, iso_ms

log = logging.getLogger("chessrep.games")

USER_AGENT = "chessrep/1.0 (self-hosted opening repertoire app)"
BATCH = 200
LICHESS_PERF = "ultraBullet,bullet,blitz,rapid,classical,correspondence"

Key = tuple[int, str]


class Cancelled(Exception):
    pass


class GameDownloader:
    def __init__(
        self,
        db: Database,
        client: httpx.Client | None = None,
        interval_hours: float = 6.0,
        sleep: Callable[[float], None] | None = None,
    ) -> None:
        self.db = db
        self.client = client or httpx.Client(timeout=httpx.Timeout(30, read=120), follow_redirects=True)
        self.interval = interval_hours * 3600
        self.cond = threading.Condition()
        self.queue: list[Key] = []
        self.running: Key | None = None
        self.cancelled: set[Key] = set()
        self.progress: dict[Key, dict[str, Any]] = {}
        self.stopping = threading.Event()
        self._sleep = sleep
        self.thread: threading.Thread | None = None

    # -------------------------------------------------------------- control

    def start(self) -> None:
        """Run downloads in a background thread (the app does this; tests call drain())."""
        if self.thread:
            return
        self.thread = threading.Thread(target=self._loop, name="game-downloader", daemon=True)
        self.thread.start()

    def stop(self) -> None:
        self.stopping.set()
        with self.cond:
            self.cond.notify_all()

    def enqueue(self, uid: int, aid: str) -> None:
        key = (uid, aid)
        with self.cond:
            if key in self.queue or key == self.running:
                return
            self.queue.append(key)
            self.progress[key] = {"running": True, "queued": True, "fetched": 0, "message": "Waiting for its turn…"}
            self.cond.notify_all()

    def cancel(self, uid: int, aid: str) -> None:
        key = (uid, aid)
        with self.cond:
            if key in self.queue:
                self.queue.remove(key)
                self.progress[key] = {"running": False, "fetched": 0, "message": "Stopped"}
            if key == self.running:
                self.cancelled.add(key)

    def status(self, uid: int, aid: str) -> dict[str, Any] | None:
        return self.progress.get((uid, aid))

    def drain(self) -> None:
        """Run every queued download now, in this thread."""
        while True:
            with self.cond:
                if not self.queue:
                    return
                key = self.queue.pop(0)
                self.running = key
            self.run(*key)

    def _loop(self) -> None:
        next_refresh = time.time() + 120 if self.interval > 0 else float("inf")
        while not self.stopping.is_set():
            with self.cond:
                while not self.queue and not self.stopping.is_set() and time.time() < next_refresh:
                    self.cond.wait(timeout=max(1.0, min(60.0, next_refresh - time.time())))
                if self.stopping.is_set():
                    return
            if not self.queue and time.time() >= next_refresh:
                for uid, acc in self.db.list_game_accounts():
                    if acc.get("site") in ("lichess", "chesscom"):
                        self.enqueue(uid, acc["id"])
                next_refresh = time.time() + self.interval
            try:
                self.drain()
            except Exception:  # never let one bad account stop the worker
                log.exception("game download failed")

    # -------------------------------------------------------------- one account

    def run(self, uid: int, aid: str) -> None:
        key = (uid, aid)
        acc = self.db.get_game_account(uid, aid)
        try:
            if not acc or acc.get("site") not in ("lichess", "chesscom"):
                self.progress.pop(key, None)
                return
            self.progress[key] = {"running": True, "fetched": 0, "message": "Starting…"}
            try:
                if acc["site"] == "lichess":
                    self._lichess(key, acc)
                else:
                    self._chesscom(key, acc)
                self._save(key, lastSyncAt=iso_ms(time.time() * 1000), lastError=None)
                self._done(key, "Up to date")
            except Cancelled:
                self._try_save(key)
                self._done(key, "Stopped")
            except Exception as e:  # noqa: BLE001 -- shown to the user on the account card
                message = str(e) or type(e).__name__
                self._try_save(key, lastError=message)
                self._done(key, "Failed", error=message)
        finally:
            with self.cond:
                self.running = None
                self.cancelled.discard(key)

    def _done(self, key: Key, message: str, **extra: Any) -> None:
        fetched = self.progress.get(key, {}).get("fetched", 0)
        self.progress[key] = {"running": False, "fetched": fetched, "message": message, **extra}

    def _bump(self, key: Key, n: int, message: str) -> None:
        p = self.progress.setdefault(key, {"running": True, "fetched": 0})
        p.update(fetched=p.get("fetched", 0) + n, message=message)

    def _check(self, key: Key) -> None:
        if key in self.cancelled or self.stopping.is_set():
            raise Cancelled

    def _wait(self, key: Key, seconds: float) -> None:
        if self._sleep:
            self._sleep(seconds)
            return
        end = time.time() + seconds
        while time.time() < end:
            self._check(key)
            self.stopping.wait(1)

    def _save(self, key: Key, **fields: Any) -> dict[str, Any] | None:
        """Update download bookkeeping on the stored account, keeping changes made meanwhile
        (a Lichess login, say). Does nothing if the account was removed."""
        uid, aid = key
        with self.db.lock:
            acc = self.db.get_game_account(uid, aid)
            if not acc:
                raise Cancelled
            for k, v in fields.items():
                if v is None:
                    acc.pop(k, None)
                else:
                    acc[k] = v
            acc["gameCount"] = self.db.count_games(uid, aid)
            self.db.save_game_account(uid, acc)
            return acc

    def _store(self, key: Key, games: list[dict[str, Any]]) -> None:
        """Store downloaded games, unless the account was removed meanwhile."""
        with self.db.lock:
            if not self.db.get_game_account(*key):
                raise Cancelled
            self.db.add_games(key[0], games)

    def _try_save(self, key: Key, **fields: Any) -> None:
        try:
            self._save(key, **fields)
        except Cancelled:
            pass  # removed meanwhile

    def _get(self, key: Key, url: str, headers: dict[str, str], stream: bool = False) -> httpx.Response:
        """GET with the 429 back-off (up to three minutes)."""
        for attempt in range(4):
            self._check(key)
            request = self.client.build_request("GET", url, headers={"User-Agent": USER_AGENT, **headers})
            res = self.client.send(request, stream=stream)
            if res.status_code != 429 or attempt == 3:
                return res
            res.close()
            self._bump(key, 0, "Asked to slow down; waiting a minute…")
            self._wait(key, 60)
        raise AssertionError("unreachable")

    # -------------------------------------------------------------- Lichess

    def _lichess(self, key: Key, acc: dict[str, Any]) -> None:
        params = {
            "moves": "true",
            "pgnInJson": "false",
            "opening": "false",
            "clocks": "false",
            "evals": "false",
            "sort": "dateAsc",
            "perfType": LICHESS_PERF,
        }
        if acc.get("lichessSince"):
            params["since"] = str(acc["lichessSince"] + 1)
        elif acc.get("since"):
            params["since"] = str(int(acc["since"]))
        url = f"https://lichess.org/api/games/user/{quote(acc['username'])}?{urlencode(params)}"
        headers = {"Accept": "application/x-ndjson"}
        token = acc.get("token")
        if token:
            headers["Authorization"] = f"Bearer {token}"
        res = self._get(key, url, headers, stream=True)
        if res.status_code == 401 and token:
            # Expired or revoked login: carry on anonymously (slower).
            res.close()
            acc = self._save(key, token=None) or acc
            token = None
            del headers["Authorization"]
            res = self._get(key, url, headers, stream=True)
        try:
            if res.status_code == 404:
                raise RuntimeError(f"Lichess user “{acc['username']}” not found")
            if res.status_code != 200:
                raise RuntimeError(f"Lichess answered {res.status_code}")
            rate = "logged in" if token else "not logged in: slower"
            newest = acc.get("lichessSince") or 0
            batch: list[dict[str, Any]] = []

            def flush() -> None:
                nonlocal batch
                if batch:
                    self._store(key, batch)
                    self._save(key, lichessSince=newest)
                    self._bump(key, len(batch), f"Downloading from Lichess ({rate})…")
                    batch = []
                self._check(key)

            for line in res.iter_lines():
                line = line.strip()
                if not line:
                    continue
                raw = json.loads(line)
                newest = max(newest, raw.get("createdAt") or 0)
                game = from_lichess(raw, acc)
                if game:
                    batch.append(game)
                if len(batch) >= BATCH:
                    flush()
            flush()
            if newest:
                self._save(key, lichessSince=newest)
        finally:
            res.close()

    # -------------------------------------------------------------- Chess.com

    def _chesscom(self, key: Key, acc: dict[str, Any]) -> None:
        user = quote(acc["username"].lower())
        res = self._get(key, f"https://api.chess.com/pub/player/{user}/games/archives", {})
        if res.status_code == 404:
            raise RuntimeError(f"Chess.com user “{acc['username']}” not found")
        if res.status_code != 200:
            raise RuntimeError(f"Chess.com answered {res.status_code}")
        archives: list[str] = res.json().get("archives") or []
        done = set(acc.get("chesscomDone") or [])
        now = datetime.now(timezone.utc)
        this_month = f"{now.year}/{now.month:02d}"
        since = acc.get("since")
        since_iso = iso_ms(since) if since else ""
        from_month = since_iso[:7].replace("-", "/") if since else ""
        todo = [u for u in archives if u not in done and u.split("/games/")[-1] >= from_month]
        failed: list[str] = []
        for i, url in enumerate(todo, 1):
            month = url.split("/games/")[-1]
            self._bump(key, 0, f"Downloading Chess.com {month} ({i}/{len(todo)})…")
            r = self._get(key, url, {})
            if r.status_code != 200:
                # Chess.com sometimes cannot serve one month (an error on their side): skip it, retry next sync.
                failed.append(month)
                continue
            games = [from_chesscom(g, acc) for g in r.json().get("games") or []]
            records = [g for g in games if g and g["playedAt"] >= since_iso]
            self._store(key, records)
            if month < this_month:
                done.add(url)
            self._save(key, chesscomDone=sorted(done))
            self._bump(key, len(records), f"Downloading Chess.com {month} ({i}/{len(todo)})…")
        if failed:
            raise RuntimeError(f"Chess.com could not send {', '.join(failed)}; trying again next sync")

"""Lichess opening-explorer proxy (SPEC §5.1): token server-side, one request at a
time, a full minute's pause after HTTP 429, cache (masters: forever, lichess: 30
days) and dedup of identical in-flight requests."""

from __future__ import annotations

import asyncio
import time

import httpx

from .db import Database

UPSTREAM = "https://explorer.lichess.ovh"
DAY = 86400.0


class ExplorerProxy:
    def __init__(self, db: Database, token: str | None, client: httpx.AsyncClient | None = None) -> None:
        self.db = db
        self.token = token
        self.client = client or httpx.AsyncClient(timeout=30)
        self.lock = asyncio.Lock()
        self.inflight: dict[str, asyncio.Future[tuple[int, str]]] = {}
        self.paused_until = 0.0

    def url(self, db: str, fen: str, ratings: str, speeds: str) -> str:
        params = httpx.QueryParams({"fen": fen, "moves": "15", "topGames": "0"})
        if db == "lichess":
            params = params.merge({"variant": "standard", "recentGames": "0", "ratings": ratings, "speeds": speeds})
        return f"{UPSTREAM}/{db}?{params}"

    async def get(self, db: str, fen: str, ratings: str, speeds: str) -> tuple[int, str]:
        if not self.token:
            return 503, '{"error":"no-token"}'
        url = self.url(db, fen, ratings, speeds)
        ttl = float("inf") if db == "masters" else 30 * DAY
        hit = self.db.cache_get(url)
        if hit and time.time() - hit[0] < ttl:
            return hit[1], hit[2]
        if url in self.inflight:
            return await self.inflight[url]
        fut: asyncio.Future[tuple[int, str]] = asyncio.get_running_loop().create_future()
        self.inflight[url] = fut
        try:
            result = await self._fetch(url)
            if result[0] == 200:
                self.db.cache_put(url, *result)
            fut.set_result(result)
            return result
        except Exception as e:
            fut.set_exception(e)
            raise
        finally:
            self.inflight.pop(url, None)

    async def _fetch(self, url: str) -> tuple[int, str]:
        async with self.lock:  # serial: one upstream request at a time
            for _ in range(2):
                wait = self.paused_until - time.time()
                if wait > 0:
                    await asyncio.sleep(wait)
                res = await self.client.get(
                    url, headers={"Authorization": f"Bearer {self.token}", "Accept": "application/json"}
                )
                if res.status_code == 429:
                    self.paused_until = time.time() + 60
                    continue
                return res.status_code, res.text
            return 429, '{"error":"rate-limited"}'

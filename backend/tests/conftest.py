import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app

PASSWORD = "correct horse"


def settings(tmp_path, **kw) -> Settings:
    base = {
        "data_dir": tmp_path / "data",
        "signup": "open",
        "lichess_token": "test-token",
        "static_dir": None,
        "secure_cookies": "auto",
        "session_days": 30,
        "games_sync_hours": 0,
    }
    base.update(kw)
    return Settings(**base)


class FakeLichess:
    """Stands in for explorer.lichess.ovh."""

    def __init__(self) -> None:
        self.calls: list[httpx.Request] = []
        self.status = 200

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.calls.append(request)
        if self.status != 200:
            return httpx.Response(self.status, json={"error": "x"})
        return httpx.Response(200, json={"white": 1, "draws": 2, "black": 3, "moves": []})


class FakeGameSites:
    """Stands in for lichess.org and api.chess.com. Tests set `routes` (path → response or callable)."""

    def __init__(self) -> None:
        self.calls: list[httpx.Request] = []
        self.routes: dict[str, object] = {}

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.calls.append(request)
        route = self.routes.get(request.url.path)
        if route is None:
            return httpx.Response(404, json={})
        return route(request) if callable(route) else route  # type: ignore[return-value]


@pytest.fixture
def fake_lichess():
    return FakeLichess()


@pytest.fixture
def sites():
    return FakeGameSites()


@pytest.fixture
def make_client(tmp_path, fake_lichess, sites):
    def make(**kw) -> TestClient:
        explorer_client = httpx.AsyncClient(transport=httpx.MockTransport(fake_lichess.handler))
        games_client = httpx.Client(transport=httpx.MockTransport(sites.handler))
        app = create_app(settings(tmp_path, **kw), explorer_client, games_client, background_downloads=False)
        app.state.downloader._sleep = lambda s: None
        return TestClient(app)

    return make


def signup(c: TestClient, username: str = "alice", password: str = PASSWORD) -> TestClient:
    r = c.post("/api/signup", json={"username": username, "password": password})
    assert r.status_code == 200, r.text
    return c


@pytest.fixture
def client(make_client):
    return signup(make_client())


def drain(c: TestClient) -> None:
    """Run the queued game downloads now."""
    c.app.state.downloader.drain()  # type: ignore[attr-defined]

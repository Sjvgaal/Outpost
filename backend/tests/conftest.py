import httpx
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.passwords import hash_password


def settings(tmp_path, **kw) -> Settings:
    base = {
        "data_dir": tmp_path / "data",
        "auth_mode": "password",
        "password_hash": hash_password("correct horse"),
        "password_plain": None,
        "lichess_token": "test-token",
        "static_dir": None,
        "secure_cookies": "auto",
        "session_days": 30,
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


@pytest.fixture
def fake_lichess():
    return FakeLichess()


@pytest.fixture
def make_client(tmp_path, fake_lichess):
    def make(**kw) -> TestClient:
        explorer_client = httpx.AsyncClient(transport=httpx.MockTransport(fake_lichess.handler))
        return TestClient(create_app(settings(tmp_path, **kw), explorer_client))

    return make


@pytest.fixture
def client(make_client):
    c = make_client()
    assert c.post("/api/login", json={"password": "correct horse"}).status_code == 204
    return c

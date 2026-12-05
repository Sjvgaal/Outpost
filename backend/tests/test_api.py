import json

from conftest import PASSWORD, signup

COURSE = {
    "format": "chessrep",
    "version": 1,
    "id": "c1",
    "title": "1.d4",
    "side": "white",
    "rootMoves": ["d4"],
    "cover": None,
    "settings": {"explorerDb": "lichess", "ratings": [1800], "speeds": ["rapid"]},
    "positions": {"K1": {"note": "base", "tags": [], "updatedAt": "x"}},
    "edges": {"R": [{"uci": "d7d5", "san": "d5", "to": "K1", "note": "", "tags": [], "main": True, "order": 0}]},
    "analyses": [],
    "createdAt": "x",
    "updatedAt": "x",
}


def note_op(key, note, ts):
    return {"op": "position", "key": key, "value": {"note": note, "tags": [], "updatedAt": "x"}, "ts": ts}


# ------------------------------------------------------------------ public


def test_health_is_public(make_client):
    c = make_client()
    assert c.get("/api/health").json() == {"app": "outpost", "signup": True, "explorer": True}


def test_api_needs_login(make_client):
    c = make_client()
    for path in ("/api/courses", "/api/me", "/api/ideas", "/api/training", "/api/game-accounts", "/api/games"):
        assert c.get(path).status_code == 401, path


# ------------------------------------------------------------------ courses


def test_put_get_list_delete(client):
    r = client.put("/api/courses/c1", json={"course": COURSE, "ts": 1000})
    assert r.status_code == 200 and r.json()["revision"] == 1
    assert client.get("/api/courses/c1").json()["course"]["positions"]["K1"]["note"] == "base"
    assert client.get("/api/courses").json() == [
        {
            "id": "c1",
            "revision": 1,
            "updatedAt": client.get("/api/courses").json()[0]["updatedAt"],
            "deleted": False,
            "title": "1.d4",
            "side": "white",
        }
    ]
    assert client.delete("/api/courses/c1").status_code == 204
    listed = client.get("/api/courses").json()
    assert listed[0]["deleted"] is True and listed[0]["revision"] == 2
    assert client.get("/api/courses/c1").status_code == 404


def test_put_rejects_mismatched_id(client):
    assert client.put("/api/courses/other", json={"course": COURSE}).status_code == 400


def test_put_with_stale_if_match_conflicts(client):
    client.put("/api/courses/c1", json={"course": COURSE})
    client.put("/api/courses/c1", json={"course": COURSE})
    r = client.put("/api/courses/c1", json={"course": COURSE}, headers={"If-Match": "1"})
    assert r.status_code == 409 and r.json()["revision"] == 2
    assert client.put("/api/courses/c1", json={"course": COURSE}, headers={"If-Match": "2"}).status_code == 200


def test_patch_merges_last_write_wins_per_item(client):
    client.put("/api/courses/c1", json={"course": COURSE, "ts": 1000})
    # iPad edits K1 at t=3000, desktop adds a K2 note at t=2000; then a stale offline edit of K1 (t=2500) arrives.
    r1 = client.patch("/api/courses/c1", json={"ops": [note_op("K1", "from the iPad", 3000)]})
    r2 = client.patch("/api/courses/c1", json={"ops": [note_op("K2", "from the desktop", 2000)]})
    r3 = client.patch("/api/courses/c1", json={"ops": [note_op("K1", "stale offline edit", 2500)]})
    assert [r.json()["revision"] for r in (r1, r2, r3)] == [2, 3, 3]
    assert r3.json()["applied"] == 0
    course = client.get("/api/courses/c1").json()["course"]
    assert course["positions"]["K1"]["note"] == "from the iPad"
    assert course["positions"]["K2"]["note"] == "from the desktop"


def test_patch_validates_ops_and_needs_the_course(client):
    assert client.patch("/api/courses/c1", json={"ops": [note_op("K1", "x", 1)]}).status_code == 404
    client.put("/api/courses/c1", json={"course": COURSE})
    bad = client.patch("/api/courses/c1", json={"ops": [{"op": "meta", "field": "id", "value": "evil", "ts": 9e15}]})
    assert bad.status_code == 400
    assert client.get("/api/courses/c1").json()["course"]["id"] == "c1"


def test_data_survives_a_restart(make_client, tmp_path):
    a = signup(make_client())
    a.put("/api/courses/c1", json={"course": COURSE})
    b = make_client()
    b.post("/api/login", json={"username": "alice", "password": PASSWORD})
    assert b.get("/api/courses/c1").json()["course"]["title"] == "1.d4"


# ------------------------------------------------------------------ explorer


def test_explorer_proxy_uses_token_and_caches(client, fake_lichess):
    fen = "rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1"
    r1 = client.get("/api/explorer", params={"fen": fen, "db": "lichess"})
    r2 = client.get("/api/explorer", params={"fen": fen, "db": "lichess"})
    assert r1.status_code == 200 and r1.json()["black"] == 3 and r2.json() == r1.json()
    assert len(fake_lichess.calls) == 1
    req = fake_lichess.calls[0]
    assert req.headers["authorization"] == "Bearer test-token"
    assert req.url.path == "/lichess" and req.url.params["ratings"] == "1800,2000,2200"


def test_explorer_needs_a_token(make_client):
    c = signup(make_client(lichess_token=None))
    r = c.get("/api/explorer", params={"fen": "x"})
    assert r.status_code == 503 and r.json() == {"error": "no-token"}


def test_explorer_does_not_cache_errors(client, fake_lichess):
    fake_lichess.status = 500
    assert client.get("/api/explorer", params={"fen": "f", "db": "masters"}).status_code == 500
    fake_lichess.status = 200
    assert client.get("/api/explorer", params={"fen": "f", "db": "masters"}).status_code == 200
    assert len(fake_lichess.calls) == 2


# ------------------------------------------------------------------ frontend


def test_serves_the_spa_with_isolation_headers(make_client, tmp_path):
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<!doctype html><title>Outpost</title>")
    (dist / "assets" / "app-123.js").write_text("console.log(1)")
    c = make_client(static_dir=dist)
    index = c.get("/")
    assert "Outpost" in index.text
    assert index.headers["cross-origin-opener-policy"] == "same-origin"
    assert index.headers["cross-origin-embedder-policy"] == "require-corp"
    assert index.headers["cache-control"] == "no-cache"
    asset = c.get("/assets/app-123.js")
    assert "immutable" in asset.headers["cache-control"]
    assert c.get("/some/deep/link").text == index.text  # SPA fallback
    assert c.get("/../../etc/passwd").text == index.text  # no path traversal
    assert c.get("/api/unknown").status_code == 404
    assert json.loads(c.get("/api/health").text)["app"] == "outpost"


def test_big_responses_are_compressed_and_keep_their_headers(client):
    big = {
        **COURSE,
        "positions": {
            f"K{i}": {"note": f"Plans and ideas number {i}.", "tags": [], "updatedAt": ""} for i in range(2000)
        },
    }
    client.put("/api/courses/c1", json={"course": big, "ts": 1000})
    r = client.get("/api/courses/c1", headers={"Accept-Encoding": "gzip"})
    assert r.headers["content-encoding"] == "gzip"
    assert r.json()["course"]["positions"]["K1999"]["note"] == "Plans and ideas number 1999."
    assert r.headers["cross-origin-embedder-policy"] == "require-corp"
    assert int(r.headers["content-length"]) < len(r.content) / 5
    # Small answers are not worth it.
    assert "content-encoding" not in client.get("/api/health", headers={"Accept-Encoding": "gzip"}).headers


def test_secrets_can_come_from_files(tmp_path, monkeypatch):
    from app.config import load_settings

    (tmp_path / "token").write_text("lip_secret\n")
    monkeypatch.delenv("LICHESS_TOKEN", raising=False)
    monkeypatch.setenv("LICHESS_TOKEN_FILE", str(tmp_path / "token"))
    monkeypatch.setenv("DATA_DIR", str(tmp_path / "d"))
    assert load_settings().lichess_token == "lip_secret"


# ------------------------------------------------------------------ trainer cards


def card(key, updated, reps=1):
    return {
        "key": key,
        "due": "2026-12-02T00:00:00Z",
        "interval": 1,
        "ease": 2.5,
        "reps": reps,
        "lapses": 0,
        "updatedAt": updated,
    }


def test_training_cards_merge_later_edit_wins(client):
    assert client.get("/api/training").json() == []
    r = client.patch(
        "/api/training/c1", json={"cards": [card("A", "2026-12-01T10:00:00Z"), card("B", "2026-12-01T10:00:00Z")]}
    )
    assert r.json()["revision"] == 1
    # A newer review of A from the iPad, and a stale one of B from an offline desktop.
    r = client.patch(
        "/api/training/c1",
        json={"cards": [card("A", "2026-12-01T12:00:00Z", reps=2), card("B", "2026-12-01T09:00:00Z", reps=7)]},
    )
    cards = r.json()["cards"]
    assert cards["A"]["reps"] == 2 and cards["B"]["reps"] == 1 and r.json()["revision"] == 2
    # Nothing new: the revision stays.
    assert (
        client.patch("/api/training/c1", json={"cards": [card("B", "2026-12-01T09:00:00Z", reps=7)]}).json()["revision"]
        == 2
    )
    assert client.get("/api/training").json() == [{"courseId": "c1", "revision": 2}]


def test_training_rejects_bad_cards(client):
    assert client.patch("/api/training/c1", json={"cards": [{"key": "A"}]}).status_code == 400


def test_training_needs_login(make_client):
    assert make_client().get("/api/training").status_code == 401


# ------------------------------------------------------------------ idea notes


def idea(iid, body, updated, **kw):
    return {"id": iid, "title": "Minority attack", "body": body, "createdAt": "x", "updatedAt": updated, **kw}


def test_ideas_later_edit_wins_and_tombstones_sync(client):
    assert client.get("/api/ideas").json() == []
    client.put("/api/ideas/i1", json={"idea": idea("i1", "b4-b5", "2026-12-01T10:00:00Z")})
    stale = client.put("/api/ideas/i1", json={"idea": idea("i1", "old text", "2026-12-01T09:00:00Z")})
    assert stale.json()["body"] == "b4-b5"
    client.put("/api/ideas/i1", json={"idea": idea("i1", "", "2026-12-01T11:00:00Z", deleted=True)})
    assert client.get("/api/ideas").json()[0]["deleted"] is True


def test_ideas_validate(client):
    assert (
        client.put("/api/ideas/i1", json={"idea": {"id": "other", "title": "x", "updatedAt": "x"}}).status_code == 400
    )
    assert client.put("/api/ideas/i1", json={"idea": {"id": "i1"}}).status_code == 400

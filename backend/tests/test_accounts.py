import json
import sqlite3

from conftest import PASSWORD, signup
from test_api import COURSE

from app.auth import COOKIE
from app.db import Database


def login(c, username="alice", password=PASSWORD):
    return c.post("/api/login", json={"username": username, "password": password})


def test_signup_logs_in_and_login_works_later(make_client):
    c = make_client()
    r = c.post("/api/signup", json={"username": "Alice", "password": PASSWORD})
    cookie = r.headers["set-cookie"].lower()
    assert r.status_code == 200 and "httponly" in cookie and "samesite=lax" in cookie
    assert c.get("/api/me").json() == {"id": 1, "username": "Alice"}
    c.post("/api/logout")
    c.cookies.clear()
    assert c.get("/api/me").status_code == 401
    assert login(c, "alice").status_code == 200  # usernames are case-insensitive
    assert c.get("/api/me").json()["username"] == "Alice"


def test_signup_validates(make_client):
    c = make_client()
    assert c.post("/api/signup", json={"username": "a", "password": PASSWORD}).status_code == 400
    assert c.post("/api/signup", json={"username": "bad name", "password": PASSWORD}).status_code == 400
    assert c.post("/api/signup", json={"username": "alice", "password": "short"}).status_code == 400
    signup(c)
    assert c.post("/api/signup", json={"username": "ALICE", "password": PASSWORD}).status_code == 409


def test_wrong_username_or_password(make_client):
    c = signup(make_client())
    c.cookies.clear()
    assert login(c, "alice", "wrong password").status_code == 401
    assert login(c, "nobody").status_code == 401
    assert login(c, "nobody").json()["detail"] == login(c, "alice", "nope").json()["detail"]


def test_login_is_throttled(make_client):
    c = make_client()
    codes = [login(c, "alice", "nope").status_code for _ in range(11)]
    assert codes[:10] == [401] * 10 and codes[10] == 429


def test_closed_signup_still_allows_the_first_account(make_client):
    c = make_client(signup="closed")
    assert c.get("/api/health").json()["signup"] is True
    signup(c)
    assert c.get("/api/health").json()["signup"] is False
    assert c.post("/api/signup", json={"username": "bob", "password": PASSWORD}).status_code == 403


def test_each_user_sees_only_their_own_data(make_client):
    alice, bob = signup(make_client()), signup(make_client(), "bob")
    alice.put("/api/courses/c1", json={"course": COURSE})
    alice.put("/api/ideas/i1", json={"idea": {"id": "i1", "title": "Minority attack", "updatedAt": "x"}})
    alice.put("/api/game-accounts/a1", json={"site": "pgn", "username": "Alice"})
    assert bob.get("/api/courses").json() == []
    assert bob.get("/api/courses/c1").status_code == 404
    assert bob.get("/api/ideas").json() == []
    assert bob.get("/api/game-accounts").json() == []
    assert bob.patch("/api/courses/c1", json={"ops": []}).status_code == 404
    # The same course id (an imported file) can exist for both users independently.
    bob.put("/api/courses/c1", json={"course": {**COURSE, "title": "Bob's"}})
    assert alice.get("/api/courses/c1").json()["course"]["title"] == "1.d4"
    bob.delete("/api/courses/c1")
    assert alice.get("/api/courses/c1").status_code == 200


def test_forged_or_expired_cookie_is_rejected(make_client):
    c = signup(make_client())
    good = c.cookies[COOKIE]
    uid, version, expires, sig = good.split(".")
    c.cookies.clear()
    c.cookies.set(COOKIE, good)
    assert c.get("/api/me").status_code == 200
    for forged in (f"2.{version}.{expires}.{sig}", f"{uid}.{version}.1.{sig}", "1.1.9999999999.forged", "junk"):
        c.cookies.clear()
        c.cookies.set(COOKIE, forged)
        assert c.get("/api/me").status_code == 401, forged


def test_changing_the_password_logs_out_other_devices(make_client):
    ipad = signup(make_client())
    desktop = make_client()
    login(desktop)
    assert desktop.get("/api/me").status_code == 200
    bad = ipad.post("/api/account/password", json={"current": "wrong", "new": "another horse"})
    assert bad.status_code == 403
    r = ipad.post("/api/account/password", json={"current": PASSWORD, "new": "another horse"})
    assert r.status_code == 200
    assert ipad.get("/api/me").status_code == 200  # this device got a new cookie
    assert desktop.get("/api/me").status_code == 401
    desktop.cookies.clear()
    assert login(desktop, password="another horse").status_code == 200


def test_secure_cookie_behind_https_proxy(make_client):
    c = make_client()
    r = c.post("/api/signup", json={"username": "alice", "password": PASSWORD}, headers={"X-Forwarded-Proto": "https"})
    assert "secure" in r.headers["set-cookie"].lower()


def test_single_user_database_goes_to_the_first_account(make_client, tmp_path):
    # A phase-3 database: no users, tables without user_id.
    path = tmp_path / "data" / "chessrep.sqlite3"
    path.parent.mkdir(parents=True)
    old = sqlite3.connect(path)
    old.executescript(
        """
        CREATE TABLE courses (id TEXT PRIMARY KEY, json TEXT NOT NULL, stamps TEXT NOT NULL DEFAULT '{}',
          revision INTEGER NOT NULL, updated_at REAL NOT NULL, deleted INTEGER NOT NULL DEFAULT 0);
        CREATE TABLE training (course_id TEXT PRIMARY KEY, cards TEXT NOT NULL, revision INTEGER NOT NULL);
        CREATE TABLE ideas (id TEXT PRIMARY KEY, json TEXT NOT NULL, updated_at TEXT NOT NULL);
        CREATE TABLE explorer_cache (key TEXT PRIMARY KEY, fetched_at REAL NOT NULL, status INTEGER NOT NULL,
          body TEXT NOT NULL);
        """
    )
    old.execute("INSERT INTO courses VALUES ('c1', ?, '{}', 4, 0, 0)", (json.dumps(COURSE),))
    old.execute("INSERT INTO training VALUES ('c1', '{}', 2)")
    old.execute("INSERT INTO ideas VALUES ('i1', ?, 'x')", (json.dumps({"id": "i1", "title": "T", "updatedAt": "x"}),))
    old.execute("INSERT INTO explorer_cache VALUES ('k', 0, 200, '{}')")
    old.commit()
    old.close()

    first = signup(make_client())
    assert first.get("/api/courses/c1").json() == {"course": COURSE, "revision": 4}
    assert first.get("/api/training").json() == [{"courseId": "c1", "revision": 2}]
    assert first.get("/api/ideas").json()[0]["title"] == "T"
    second = signup(make_client(), "bob")
    assert second.get("/api/courses").json() == []
    db = Database(path)  # opening again is a no-op
    assert db.cache_get("k") is not None
    assert db.conn.execute("PRAGMA user_version").fetchone()[0] == 2

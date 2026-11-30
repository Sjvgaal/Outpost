import json

import httpx
from conftest import drain, signup

LICHESS_PATH = "/api/games/user/alice_test"


def li_game(gid, created, moves="e4 e5 Nf3 Nc6"):
    return {
        "id": gid,
        "rated": True,
        "variant": "standard",
        "speed": "blitz",
        "createdAt": created,
        "status": "resign",
        "players": {
            "white": {"user": {"name": "Alice_Test", "id": "alice_test"}, "rating": 1800},
            "black": {"user": {"name": "Opponent", "id": "opponent"}, "rating": 1750},
        },
        "winner": "white",
        "moves": moves,
    }


def ndjson(games):
    return httpx.Response(200, text="".join(json.dumps(g) + "\n" for g in games))


def add(c, aid="a1", site="lichess", username="alice_test", **kw):
    r = c.put(f"/api/game-accounts/{aid}", json={"site": site, "username": username, **kw})
    assert r.status_code == 200, r.text
    return r.json()


def all_games(c):
    out, after = [], 0
    while True:
        page = c.get("/api/games", params={"after": after, "limit": 2}).json()
        out += page["games"]
        after = page["next"]
        if not page["more"]:
            return out


def test_lichess_download_resumes_from_the_newest_game(client, sites):
    sites.routes[LICHESS_PATH] = ndjson([li_game("g1", 1000), li_game("g2", 2000)])
    acc = add(client)
    assert acc["status"]["queued"] is True and acc["lichessLogin"] is False
    drain(client)
    [listed] = client.get("/api/game-accounts").json()
    assert listed["gameCount"] == 2 and listed["lichessSince"] == 2000 and listed["status"]["message"] == "Up to date"
    assert [g["id"] for g in all_games(client)] == ["lichess:g1", "lichess:g2"]
    req = sites.calls[-1]
    assert req.headers["user-agent"].startswith("outpost/") and "since" not in req.url.params

    sites.routes[LICHESS_PATH] = ndjson([li_game("g3", 3000)])
    client.post("/api/game-accounts/a1/sync")
    drain(client)
    assert sites.calls[-1].url.params["since"] == "2001"
    assert client.get("/api/game-accounts").json()[0]["gameCount"] == 3
    # Only new games after a cursor.
    first = client.get("/api/games", params={"after": 0, "limit": 2}).json()
    assert [g["id"] for g in client.get("/api/games", params={"after": first["next"]}).json()["games"]] == [
        "lichess:g3"
    ]


def test_since_date_and_lichess_login(client, sites):
    seen = []

    def handler(request):
        seen.append(request)
        if request.headers.get("authorization") == "Bearer expired":
            return httpx.Response(401, json={})
        return ndjson([li_game("g1", 5000)])

    sites.routes[LICHESS_PATH] = handler
    add(client, since=4000)
    drain(client)
    assert seen[-1].url.params["since"] == "4000" and "authorization" not in seen[-1].headers
    # Logging in to Lichess stores the token (never sent back) and downloads again with it.
    acc = add(client, token="expired")
    assert acc["lichessLogin"] is True and "token" not in acc
    drain(client)
    # The token was refused: the download carried on without it and the login is dropped.
    assert [r.headers.get("authorization") for r in seen[-2:]] == ["Bearer expired", None]
    assert client.get("/api/game-accounts").json()[0]["lichessLogin"] is False


def test_rate_limit_waits_and_retries(client, sites):
    answers = [httpx.Response(429, json={}), ndjson([li_game("g1", 1000)])]
    sites.routes[LICHESS_PATH] = lambda request: answers.pop(0)
    waits = []
    client.app.state.downloader._sleep = waits.append
    add(client)
    drain(client)
    assert waits == [60] and client.get("/api/game-accounts").json()[0]["gameCount"] == 1


def test_unknown_user_is_reported(client):
    add(client, username="nobody_here")
    drain(client)
    [acc] = client.get("/api/game-accounts").json()
    assert "not found" in acc["lastError"] and acc["status"]["error"] == acc["lastError"]


def test_chesscom_finished_months_are_fetched_once(client, sites):
    def month(games):
        return httpx.Response(200, json={"games": games})

    def cc(uuid, end, result="win"):
        return {
            "url": f"https://www.chess.com/game/live/{uuid}",
            "uuid": uuid,
            "pgn": '[White "Alice_Test"]\n[Black "Opp"]\n\n1. d4 d5 2. c4 1-0',
            "end_time": end,
            "rated": True,
            "time_class": "rapid",
            "rules": "chess",
            "white": {"username": "Alice_Test", "rating": 1500, "result": result},
            "black": {"username": "Opp", "rating": 1400, "result": "resigned"},
        }

    base = "https://api.chess.com/pub/player/alice_test/games"
    sites.routes["/pub/player/alice_test/games/archives"] = httpx.Response(
        200, json={"archives": [f"{base}/2020/01", f"{base}/2020/02", f"{base}/2999/12"]}
    )
    sites.routes["/pub/player/alice_test/games/2020/01"] = month([cc("u1", 1578000000)])  # 2020-01-02
    sites.routes["/pub/player/alice_test/games/2020/02"] = month([cc("u2", 1580600000), cc("u3", 1582900000)])
    sites.routes["/pub/player/alice_test/games/2999/12"] = month([])
    add(client, site="chesscom", username="Alice_Test", since=1581000000000)  # 2020-02-06
    drain(client)
    [acc] = client.get("/api/game-accounts").json()
    # January is before the "since" date; of February only u3 is after it.
    assert [g["id"] for g in all_games(client)] == ["chesscom:u3"] and acc["gameCount"] == 1
    assert acc["chesscomDone"] == [f"{base}/2020/02"]  # 2999/12 is "this month or later": fetched again
    fetched = len(sites.calls)
    client.post("/api/game-accounts/a1/sync")
    drain(client)
    paths = [r.url.path for r in sites.calls[fetched:]]
    assert paths == ["/pub/player/alice_test/games/archives", "/pub/player/alice_test/games/2999/12"]


def test_a_month_chess_com_cannot_send_is_skipped_and_retried(client, sites):
    base = "https://api.chess.com/pub/player/alice_test/games"
    sites.routes["/pub/player/alice_test/games/archives"] = httpx.Response(
        200, json={"archives": [f"{base}/2020/01", f"{base}/2020/02"]}
    )
    sites.routes["/pub/player/alice_test/games/2020/01"] = httpx.Response(404, json={"message": "internal error"})
    sites.routes["/pub/player/alice_test/games/2020/02"] = httpx.Response(200, json={"games": []})
    add(client, site="chesscom", username="alice_test")
    drain(client)
    [acc] = client.get("/api/game-accounts").json()
    assert "could not send 2020/01" in acc["lastError"] and acc["chesscomDone"] == [f"{base}/2020/02"]
    sites.routes["/pub/player/alice_test/games/2020/01"] = httpx.Response(200, json={"games": []})
    client.post("/api/game-accounts/a1/sync")
    drain(client)
    [acc] = client.get("/api/game-accounts").json()
    assert "lastError" not in acc and len(acc["chesscomDone"]) == 2


def test_cancel_and_remove_mid_download(client, sites):
    downloader = client.app.state.downloader

    def handler(request):
        downloader.cancel(1, "a1")  # the user presses Stop while games stream in
        return ndjson([li_game(f"g{i}", i) for i in range(1, 500)])

    sites.routes[LICHESS_PATH] = handler
    add(client)
    drain(client)
    [acc] = client.get("/api/game-accounts").json()
    assert acc["status"]["message"] == "Stopped" and acc["gameCount"] == 200  # the first batch was kept
    assert acc["lichessSince"] == 200

    def remove(request):
        client.delete("/api/game-accounts/a1")
        return ndjson([li_game("late", 10_000)])

    sites.routes[LICHESS_PATH] = remove
    client.post("/api/game-accounts/a1/sync")
    drain(client)
    assert client.get("/api/game-accounts").json() == []  # not brought back by the download
    assert all(g["accountId"] != "a1" for g in all_games(client))


def test_accounts_cannot_change_site_or_username_or_duplicate(client):
    add(client, site="pgn", username="Me")
    assert client.put("/api/game-accounts/a1", json={"site": "lichess", "username": "Me"}).status_code == 400
    assert client.put("/api/game-accounts/a2", json={"site": "pgn", "username": "me"}).status_code == 409
    assert client.put("/api/game-accounts/a3", json={"site": "fide", "username": "x"}).status_code == 400


def pgn_game(gid, aid="p1"):
    return {
        "id": gid,
        "site": "pgn",
        "accountId": aid,
        "url": "",
        "playedAt": "2026-01-01T00:00:00.000Z",
        "speed": "classical",
        "rated": False,
        "white": {"name": "Me"},
        "black": {"name": "Club opponent"},
        "myColor": "white",
        "result": "1-0",
        "moves": "e4 e5",
    }


def test_pgn_games_upload_and_account_removal(client):
    add(client, "p1", site="pgn", username="Me")
    add(client, "l1")
    assert client.post("/api/games", json={"games": [pgn_game("pgn:1"), pgn_game("pgn:2")]}).json() == {"added": 2}
    assert client.post("/api/games", json={"games": [pgn_game("pgn:2")]}).json() == {"added": 0}
    assert client.post("/api/games", json={"games": [pgn_game("x", aid="l1")]}).status_code == 400
    assert client.post("/api/games", json={"games": [{**pgn_game("y"), "result": "?"}]}).status_code == 400
    accounts = {a["id"]: a for a in client.get("/api/game-accounts").json()}
    assert accounts["p1"]["gameCount"] == 2 and "lichessLogin" not in accounts["p1"]

    client.put("/api/game-notes/pgn:1", json={"notes": {"K": "I missed Nf3"}, "updatedAt": "2026-01-02T00:00:00Z"})
    assert client.delete("/api/game-accounts/p1").status_code == 204
    assert all_games(client) == [] and client.get("/api/game-notes").json() == []


def test_otb_flag_on_pgn_accounts(client):
    assert add(client, "p1", site="pgn", username="Me", otb=True)["otb"] is True
    # It can be switched later; other sites ignore it.
    assert add(client, "p1", site="pgn", username="Me", otb=False)["otb"] is False
    assert "otb" not in add(client, "l1", otb=True)


def test_scouted_accounts_download_like_your_own(client, sites):
    sites.routes[LICHESS_PATH] = ndjson([li_game("g1", 1000)])
    acc = add(client, "s1", username="alice_test", scout=True, since=500)
    assert acc["scout"] is True and acc["since"] == 500
    drain(client)
    assert [g["accountId"] for g in all_games(client)] == ["s1"]
    # The flag is set when adding; later updates (e.g. a sync) keep it.
    assert add(client, "s1", username="alice_test")["scout"] is True
    assert "scout" not in add(client, "p1", site="pgn", username="Me", scout=True)


def test_removing_one_pgn_game_leaves_a_tombstone_for_other_devices(client):
    add(client, "p1", site="pgn", username="Me")
    add(client, "l1")
    client.post("/api/games", json={"games": [pgn_game("pgn:1"), pgn_game("pgn:2")]})
    cursor = client.get("/api/games", params={"after": 0}).json()["next"]

    assert client.delete("/api/games/pgn:1").status_code == 204
    assert client.delete("/api/games/pgn:1").status_code == 404  # already gone
    assert client.delete("/api/games/nope").status_code == 404
    # A device that already had both games learns that one was removed.
    assert client.get("/api/games", params={"after": cursor}).json()["games"] == [{"id": "pgn:1", "deleted": True}]
    accounts = {a["id"]: a for a in client.get("/api/game-accounts").json()}
    assert accounts["p1"]["gameCount"] == 1

    # Importing it again brings it back.
    assert client.post("/api/games", json={"games": [pgn_game("pgn:1")]}).json() == {"added": 1}
    assert sorted(g["id"] for g in all_games(client)) == ["pgn:1", "pgn:2"]


def test_removing_games_is_per_user_and_only_for_pgn_games(make_client, sites):
    sites.routes[LICHESS_PATH] = ndjson([li_game("g1", 1000)])
    alice, bob = signup(make_client()), signup(make_client(), "bob")
    add(alice, "p1", site="pgn", username="Me")
    alice.post("/api/games", json={"games": [pgn_game("pgn:1")]})
    assert bob.delete("/api/games/pgn:1").status_code == 404
    add(alice)
    drain(alice)
    assert alice.delete("/api/games/lichess:g1").status_code == 400


def test_game_notes_later_edit_wins(client):
    put = lambda notes, at: client.put("/api/game-notes/g1", json={"notes": notes, "updatedAt": at}).json()
    assert put({"K": "new"}, "2026-01-02T00:00:00Z")["notes"] == {"K": "new"}
    assert put({"K": "stale"}, "2026-01-01T00:00:00Z")["notes"] == {"K": "new"}
    assert client.get("/api/game-notes").json() == [
        {"gameId": "g1", "notes": {"K": "new"}, "updatedAt": "2026-01-02T00:00:00Z"}
    ]


def test_games_are_per_user(make_client, sites):
    sites.routes[LICHESS_PATH] = ndjson([li_game("g1", 1000)])
    alice, bob = signup(make_client()), signup(make_client(), "bob")
    add(alice)
    add(bob)  # bob follows the same Lichess player: his own copy
    drain(alice)
    drain(bob)
    assert len(all_games(alice)) == 1 and len(all_games(bob)) == 1
    alice.delete("/api/game-accounts/a1")
    assert all_games(alice) == [] and len(all_games(bob)) == 1

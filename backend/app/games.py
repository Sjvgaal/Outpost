"""Game import normalisers, mirroring fromLichess / fromChesscom in frontend/src/core/games.ts.

Both are tested against testdata/game-import-vectors.json: change one, change both.
"""

from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Any

SPEEDS = ("ultraBullet", "bullet", "blitz", "rapid", "classical", "correspondence")
LICHESS_UNFINISHED = {"created", "started", "aborted", "noStart", "unknownFinish"}
CHESSCOM_DRAWS = {"agreed", "repetition", "stalemate", "insufficient", "50move", "timevsinsufficient"}
CHESSCOM_SPEEDS = {"bullet": "bullet", "blitz": "blitz", "rapid": "rapid", "daily": "correspondence"}
INITIAL_BOARD = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR"


def iso_ms(ms: float) -> str:
    """Like JavaScript's Date.toISOString(): UTC with milliseconds and a Z."""
    t = datetime.fromtimestamp(ms / 1000, tz=timezone.utc)
    return t.strftime("%Y-%m-%dT%H:%M:%S.") + f"{t.microsecond // 1000:03d}Z"


def player(name: str, rating: Any) -> dict[str, Any]:
    return {"name": name, "rating": rating} if rating else {"name": name}


def from_lichess(g: dict[str, Any], account: dict[str, Any]) -> dict[str, Any] | None:
    """A Lichess NDJSON game, or None for variants, custom starts and unfinished games."""
    players = g.get("players")
    if not g.get("id") or not players or not g.get("moves"):
        return None
    if g.get("variant") != "standard" or g.get("initialFen"):
        return None
    if not g.get("status") or g["status"] in LICHESS_UNFINISHED:
        return None

    def name(p: dict[str, Any]) -> str:
        user = p.get("user") or {}
        if user.get("name") is not None:
            return user["name"]
        return f"Stockfish level {p['aiLevel']}" if p.get("aiLevel") else "Anonymous"

    me = account["username"].lower()
    white, black = players.get("white") or {}, players.get("black") or {}
    wuser = white.get("user") or {}
    my_color = "white" if wuser.get("id") == me or (wuser.get("name") or "").lower() == me else "black"
    speed = g.get("speed") if g.get("speed") in SPEEDS else "blitz"
    winner = g.get("winner")
    return {
        "id": f"lichess:{g['id']}",
        "site": "lichess",
        "accountId": account["id"],
        "url": f"https://lichess.org/{g['id']}{'/black' if my_color == 'black' else ''}",
        "playedAt": iso_ms(g.get("createdAt") or 0),
        "speed": speed,
        "rated": bool(g.get("rated")),
        "white": player(name(white), white.get("rating")),
        "black": player(name(black), black.get("rating")),
        "myColor": my_color,
        "result": "1-0" if winner == "white" else "0-1" if winner == "black" else "1/2-1/2",
        "moves": g["moves"].strip(),
    }


_HEADER = re.compile(r"^\s*\[.*\]\s*$", re.MULTILINE)
_COMMENT = re.compile(r"\{[^}]*\}")
_LINE_COMMENT = re.compile(r";[^\n]*")
_MOVE_NUMBER = re.compile(r"^\d+\.+")
_RESULTS = {"1-0", "0-1", "1/2-1/2", "*"}


def pgn_mainline(pgn: str) -> list[str]:
    """SAN moves of the first game's main line (as chessops' parsePgn reads them): no
    comments, variations, NAGs, move numbers, results or !? annotations."""
    text = _HEADER.sub(" ", pgn)
    text = _COMMENT.sub(" ", text)
    text = _LINE_COMMENT.sub(" ", text)
    out: list[str] = []
    depth = 0
    for raw in re.findall(r"\(|\)|[^\s()]+", text):
        if raw == "(":
            depth += 1
            continue
        if raw == ")":
            depth = max(0, depth - 1)
            continue
        if depth:
            continue
        token = _MOVE_NUMBER.sub("", raw)
        if not token or token.startswith("$") or token in _RESULTS:
            if token in _RESULTS and out:
                break
            continue
        token = token.rstrip("!?")
        if token:
            out.append(token)
    return out


def from_chesscom(g: dict[str, Any], account: dict[str, Any]) -> dict[str, Any] | None:
    """A Chess.com archive game, or None for variants and custom starts."""
    white, black = g.get("white") or {}, g.get("black") or {}
    if not g.get("pgn") or not white.get("username") or not black.get("username"):
        return None
    if g.get("rules") and g["rules"] != "chess":
        return None
    if g.get("initial_setup") and g["initial_setup"].split(" ")[0] != INITIAL_BOARD:
        return None
    if white.get("result") == "win":
        result = "1-0"
    elif black.get("result") == "win":
        result = "0-1"
    elif white.get("result") in CHESSCOM_DRAWS:
        result = "1/2-1/2"
    else:
        return None
    me = account["username"].lower()
    my_color = "white" if white["username"].lower() == me else "black"
    return {
        "id": f"chesscom:{g.get('uuid') or g.get('url')}",
        "site": "chesscom",
        "accountId": account["id"],
        "url": g.get("url") or "",
        "playedAt": iso_ms((g.get("end_time") or 0) * 1000),
        "speed": CHESSCOM_SPEEDS.get(g.get("time_class") or "", "blitz"),
        "rated": g.get("rated") is not False,
        "white": player(white["username"], white.get("rating")),
        "black": player(black["username"], black.get("rating")),
        "myColor": my_color,
        "result": result,
        "moves": " ".join(pgn_mainline(g["pgn"])),
    }

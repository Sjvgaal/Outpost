import json
from pathlib import Path

import pytest

from app.games import from_chesscom, from_lichess, pgn_mainline

VECTORS = json.loads((Path(__file__).parents[2] / "testdata" / "game-import-vectors.json").read_text())


@pytest.mark.parametrize("case", VECTORS["lichess"], ids=lambda c: c["name"])
def test_lichess_matches_the_frontend(case):
    assert from_lichess(case["raw"], case["account"]) == case["expected"]


@pytest.mark.parametrize("case", VECTORS["chesscom"], ids=lambda c: c["name"])
def test_chesscom_matches_the_frontend(case):
    assert from_chesscom(case["raw"], case["account"]) == case["expected"]


def test_pgn_mainline_stops_at_the_result():
    assert pgn_mainline('1. e4 e5 1-0\n\n[Event "next"]\n\n1. d4 d5 0-1') == ["e4", "e5"]

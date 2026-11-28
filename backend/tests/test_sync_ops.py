import copy
import json
from pathlib import Path

import pytest

from app.sync_ops import apply_ops, validate_op

VECTORS = json.loads((Path(__file__).parents[2] / "testdata" / "sync-vectors.json").read_text())["vectors"]


@pytest.mark.parametrize("v", VECTORS, ids=[v["name"] for v in VECTORS])
def test_shared_vectors(v):
    course = copy.deepcopy(v["course"])
    stamps = dict(v["stamps"])
    apply_ops(course, [validate_op(op) for op in v["ops"]], stamps)
    assert course == v["expected"]
    assert stamps == v["expectedStamps"]


@pytest.mark.parametrize(
    "op",
    [
        {"op": "meta", "field": "id", "value": "x", "ts": 1},
        {"op": "position", "key": 3, "value": None, "ts": 1},
        {"op": "edge", "from": "a", "uci": "e2e4", "value": {"uci": "d2d4"}, "ts": 1},
        {"op": "nope", "ts": 1},
        {"op": "position", "key": "a", "value": None},
    ],
)
def test_rejects_malformed_ops(op):
    with pytest.raises(ValueError):
        validate_op(op)

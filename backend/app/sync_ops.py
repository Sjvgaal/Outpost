"""Last-write-wins course merging. Mirrors frontend/src/core/sync-ops.ts.

Both implementations are checked against testdata/sync-vectors.json.
"""

from __future__ import annotations

from typing import Any

META_FIELDS = ("title", "side", "rootMoves", "rootFen", "cover", "settings")

Course = dict[str, Any]
Op = dict[str, Any]


def item_id(op: Op) -> str:
    kind = op["op"]
    if kind == "meta":
        return f"m:{op['field']}"
    if kind == "position":
        return f"p:{op['key']}"
    if kind == "edge":
        return f"e:{op['from']}|{op['uci']}"
    if kind == "analysis":
        return f"a:{op['id']}"
    raise ValueError(f"unknown op {kind!r}")


def validate_op(op: Any) -> Op:
    """Reject malformed ops before touching a course."""
    if not isinstance(op, dict) or not isinstance(op.get("ts"), (int, float)):
        raise ValueError("op needs a numeric ts")  # noqa: TRY004 -- all malformed input is a ValueError (HTTP 400)
    kind = op.get("op")
    if kind == "meta":
        if op.get("field") not in META_FIELDS:
            raise ValueError("unknown meta field")
    elif kind == "position":
        if not isinstance(op.get("key"), str) or not (op.get("value") is None or isinstance(op["value"], dict)):
            raise ValueError("bad position op")
    elif kind == "edge":
        if not isinstance(op.get("from"), str) or not isinstance(op.get("uci"), str):
            raise ValueError("bad edge op")
        value = op.get("value")
        if value is not None and (not isinstance(value, dict) or value.get("uci") != op["uci"]):
            raise ValueError("edge value must match its uci")
    elif kind == "analysis":
        if not isinstance(op.get("id"), str) or not (op.get("value") is None or isinstance(op["value"], dict)):
            raise ValueError("bad analysis op")
    else:
        raise ValueError(f"unknown op {kind!r}")
    return op


def apply_ops(course: Course, ops: list[Op], stamps: dict[str, float]) -> int:
    """Apply ops in place, last-write-wins per item (ties go to the incoming op)."""
    applied = 0
    touched: set[str] = set()
    for op in ops:
        iid = item_id(op)
        if stamps.get(iid, float("-inf")) > op["ts"]:
            continue
        stamps[iid] = op["ts"]
        applied += 1
        kind = op["op"]
        if kind == "meta":
            if op["field"] == "rootFen" and op.get("value") is None:
                course.pop("rootFen", None)
            else:
                course[op["field"]] = op.get("value")
        elif kind == "position":
            positions = course.setdefault("positions", {})
            if op.get("value"):
                positions[op["key"]] = op["value"]
            else:
                positions.pop(op["key"], None)
        elif kind == "edge":
            edges = course.setdefault("edges", {})
            lst = [e for e in edges.get(op["from"], []) if e.get("uci") != op["uci"]]
            if op.get("value"):
                lst.append(op["value"])
            if lst:
                edges[op["from"]] = lst
            else:
                edges.pop(op["from"], None)
            touched.add(op["from"])
        elif kind == "analysis":
            analyses = [a for a in course.get("analyses", []) if a.get("id") != op["id"]]
            if op.get("value"):
                analyses.append(op["value"])
            analyses.sort(key=lambda a: (a.get("createdAt", ""), a.get("id", "")))
            course["analyses"] = analyses
    for key in touched:
        normalize_edges(course, key)
    return applied


def normalize_edges(course: Course, key: str) -> None:
    """Exactly one main move per position: the first main in book order, else the first move."""
    lst = course.get("edges", {}).get(key)
    if not lst:
        return
    lst.sort(key=lambda e: (e.get("order", 0), e.get("uci", "")))
    main = next((e for e in lst if e.get("main")), lst[0])
    for e in lst:
        e["main"] = e is main


def initial_stamps(course: Course, ts: float) -> dict[str, float]:
    """Stamps for every item of a freshly uploaded course."""
    stamps: dict[str, float] = {f"m:{f}": ts for f in META_FIELDS}
    for key in course.get("positions", {}):
        stamps[f"p:{key}"] = ts
    for frm, lst in course.get("edges", {}).items():
        for e in lst:
            stamps[f"e:{frm}|{e.get('uci')}"] = ts
    for a in course.get("analyses", []):
        stamps[f"a:{a.get('id')}"] = ts
    return stamps

/**
 * Fine-grained course changes for syncing between devices (SPEC §7).
 *
 * A course is split into items: each meta field, each position, each edge
 * (fromKey + uci) and each saved analysis. `diffCourse` turns two versions
 * into item operations; `applyOps` applies them with last-write-wins per item,
 * using a stamp (ms) per item. The backend (backend/app/sync_ops.py) implements
 * the same rules; tests/fixtures/sync-vectors.json is checked by both.
 */
import type { PositionKey } from './fen-key';
import type { Analysis, Course, Edge, PositionData } from './types';

export const META_FIELDS = ['title', 'side', 'rootMoves', 'rootFen', 'cover', 'settings'] as const;
export type MetaField = (typeof META_FIELDS)[number];

export type SyncOp =
  | { op: 'meta'; field: MetaField; value: unknown; ts: number }
  | { op: 'position'; key: PositionKey; value: PositionData | null; ts: number }
  | { op: 'edge'; from: PositionKey; uci: string; value: Edge | null; ts: number }
  | { op: 'analysis'; id: string; value: Analysis | null; ts: number };

/** Item id used for stamps. */
export function itemId(op: SyncOp): string {
  switch (op.op) {
    case 'meta':
      return `m:${op.field}`;
    case 'position':
      return `p:${op.key}`;
    case 'edge':
      return `e:${op.from}|${op.uci}`;
    case 'analysis':
      return `a:${op.id}`;
  }
}

/** Stable JSON (sorted keys) for comparing values. */
export function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v)
      .sort()
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

const same = (a: unknown, b: unknown) => stable(a) === stable(b);

/** Operations that turn `from` into `to` (same course id), all stamped `ts`. */
export function diffCourse(from: Course, to: Course, ts: number): SyncOp[] {
  const ops: SyncOp[] = [];
  for (const field of META_FIELDS) {
    if (!same(from[field], to[field])) ops.push({ op: 'meta', field, value: to[field] ?? null, ts });
  }
  for (const key of new Set([...Object.keys(from.positions), ...Object.keys(to.positions)])) {
    const a = from.positions[key];
    const b = to.positions[key];
    if (!same(a, b)) ops.push({ op: 'position', key, value: b ?? null, ts });
  }
  for (const fromKey of new Set([...Object.keys(from.edges), ...Object.keys(to.edges)])) {
    const a = new Map((from.edges[fromKey] ?? []).map((e) => [e.uci, e]));
    const b = new Map((to.edges[fromKey] ?? []).map((e) => [e.uci, e]));
    for (const uci of new Set([...a.keys(), ...b.keys()])) {
      if (!same(a.get(uci), b.get(uci))) ops.push({ op: 'edge', from: fromKey, uci, value: b.get(uci) ?? null, ts });
    }
  }
  const fa = new Map(from.analyses.map((x) => [x.id, x]));
  const ta = new Map(to.analyses.map((x) => [x.id, x]));
  for (const id of new Set([...fa.keys(), ...ta.keys()])) {
    if (!same(fa.get(id), ta.get(id))) ops.push({ op: 'analysis', id, value: ta.get(id) ?? null, ts });
  }
  return ops;
}

/**
 * Apply operations in place, last-write-wins per item: an op older than the
 * item's stamp is ignored. Ties go to the incoming op. Returns how many applied.
 * Afterwards every touched position keeps exactly one main move.
 */
export function applyOps(course: Course, ops: readonly SyncOp[], stamps: Record<string, number> = {}): number {
  let applied = 0;
  const touched = new Set<PositionKey>();
  for (const op of ops) {
    const id = itemId(op);
    if ((stamps[id] ?? -Infinity) > op.ts) continue;
    stamps[id] = op.ts;
    applied++;
    switch (op.op) {
      case 'meta':
        if (op.field === 'rootFen' && (op.value === null || op.value === undefined)) delete course.rootFen;
        else (course as unknown as Record<string, unknown>)[op.field] = op.value;
        break;
      case 'position':
        if (op.value) course.positions[op.key] = op.value;
        else delete course.positions[op.key];
        break;
      case 'edge': {
        const list = (course.edges[op.from] ?? []).filter((e) => e.uci !== op.uci);
        if (op.value) list.push(op.value);
        if (list.length) course.edges[op.from] = list;
        else delete course.edges[op.from];
        touched.add(op.from);
        break;
      }
      case 'analysis': {
        course.analyses = course.analyses.filter((a) => a.id !== op.id);
        if (op.value) course.analyses.push(op.value);
        course.analyses.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
        break;
      }
    }
  }
  for (const key of touched) normalizeEdges(course, key);
  return applied;
}

/**
 * After merging edits from two devices a position could end up with two main
 * moves, or none. Keep the first main move in book order (then uci); if there
 * is none, the first move becomes main. Edges are kept sorted by order, uci.
 */
export function normalizeEdges(course: Course, key: PositionKey): void {
  const list = course.edges[key];
  if (!list) return;
  list.sort((a, b) => a.order - b.order || a.uci.localeCompare(b.uci));
  const main = list.find((e) => e.main) ?? list[0];
  for (const e of list) e.main = e === main;
}

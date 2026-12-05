/**
 * Course graph operations. A course is a graph of positions (by normalised key)
 * and moves (edges), not a tree: a position may have several parents, and lines
 * may even cycle back (1.Nf3 Nf6 2.Ng1 Ng8).
 *
 * Mutating functions change the course in place and bump `updatedAt`.
 * Callers that need undo should snapshot with `cloneCourse` first.
 */
import type { Position } from 'chessops/chess';
import { positionFromFen, positionFromKey, positionKey, type PositionKey } from './fen-key';
import { moveFromUci, parseSanLine, playLegal, startPosition, type PlayedMove } from './moves';
import type { Course, CourseSettings, Edge, PositionData, Side, TranspositionEdge } from './types';

/**
 * Placeholder defaults. The real defaults are an open decision (SPEC §11.1)
 * and get settled when the explorer is built in phase 2.
 */
export const DEFAULT_COURSE_SETTINGS: CourseSettings = {
  explorerDb: 'lichess',
  ratings: [1800, 2000, 2200],
  speeds: ['rapid', 'classical'],
};

export function nowIso(): string {
  return new Date().toISOString();
}

/** RFC 4122 v4 id. Uses getRandomValues so it also works outside secure contexts (iPad over plain-HTTP LAN). */
export function newId(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export interface NewCourseOptions {
  title: string;
  side: Side;
  /** SAN line from the start (or from rootFen), e.g. "1.d4" or "e4 c5". */
  rootLine?: string;
  rootFen?: string;
}

export function createCourse(opts: NewCourseOptions): Course {
  const start = opts.rootFen ? positionFromFen(opts.rootFen) : startPosition();
  const { moves } = parseSanLine(start, opts.rootLine ?? '');
  const ts = nowIso();
  const course: Course = {
    format: 'chessrep',
    version: 1,
    id: newId(),
    title: opts.title.trim() || 'Untitled course',
    side: opts.side,
    rootMoves: moves.map((m) => m.san),
    cover: null,
    settings: structuredClone(DEFAULT_COURSE_SETTINGS),
    positions: {},
    edges: {},
    analyses: [],
    createdAt: ts,
    updatedAt: ts,
  };
  if (opts.rootFen) course.rootFen = opts.rootFen.trim();
  return course;
}

export function cloneCourse(course: Course): Course {
  return structuredClone(course);
}

function touch(course: Course): void {
  course.updatedAt = nowIso();
}

/** The position the course starts from, before the root moves. */
export function startOf(course: Course): Position {
  return course.rootFen ? positionFromFen(course.rootFen) : startPosition();
}

/** The root moves played out: the position (with real move counters) and the moves. */
export function rootLine(course: Course): { pos: Position; moves: PlayedMove[] } {
  return parseSanLine(startOf(course), course.rootMoves.join(' '));
}

export function rootPosition(course: Course): Position {
  return rootLine(course).pos;
}

export function rootKey(course: Course): PositionKey {
  return positionKey(rootPosition(course));
}

/** Edges from a position, in book order (by `order`). */
export function edgesFrom(course: Course, key: PositionKey): Edge[] {
  return [...(course.edges[key] ?? [])].sort((a, b) => a.order - b.order);
}

/** Edges with the main move first, then book order. */
export function edgesMainFirst(course: Course, key: PositionKey): Edge[] {
  return edgesFrom(course, key).sort((a, b) => Number(b.main) - Number(a.main));
}

export function getEdge(course: Course, fromKey: PositionKey, uci: string): Edge | undefined {
  return course.edges[fromKey]?.find((e) => e.uci === uci);
}

export function mainEdge(course: Course, key: PositionKey): Edge | undefined {
  const edges = edgesFrom(course, key);
  return edges.find((e) => e.main) ?? edges[0];
}

/** All keys that are in the book: the root and every position reachable from it. */
export function reachableKeys(course: Course): Set<PositionKey> {
  const root = rootKey(course);
  const seen = new Set<PositionKey>([root]);
  const queue = [root];
  while (queue.length) {
    const key = queue.shift()!;
    for (const e of course.edges[key] ?? []) {
      if (!seen.has(e.to)) {
        seen.add(e.to);
        queue.push(e.to);
      }
    }
  }
  return seen;
}

export function isInBook(course: Course, key: PositionKey, book = reachableKeys(course)): boolean {
  return book.has(key);
}

/** Parents of every position: toKey → edges leading to it (with their from key). */
export function parentIndex(course: Course): Map<PositionKey, { from: PositionKey; edge: Edge }[]> {
  const idx = new Map<PositionKey, { from: PositionKey; edge: Edge }[]>();
  for (const [from, edges] of Object.entries(course.edges)) {
    for (const edge of edges) {
      let list = idx.get(edge.to);
      if (!list) idx.set(edge.to, (list = []));
      list.push({ from, edge });
    }
  }
  return idx;
}

/**
 * Shortest path of edges from the root to `key` (preferring main moves), or
 * undefined if the key is not in the book. The root itself gives [].
 */
export function pathTo(course: Course, key: PositionKey): Edge[] | undefined {
  const root = rootKey(course);
  if (key === root) return [];
  const prev = new Map<PositionKey, { from: PositionKey; edge: Edge }>();
  const seen = new Set([root]);
  const queue = [root];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const edge of edgesMainFirst(course, cur)) {
      if (seen.has(edge.to)) continue;
      seen.add(edge.to);
      prev.set(edge.to, { from: cur, edge });
      if (edge.to === key) {
        const path: Edge[] = [];
        let k = key;
        while (k !== root) {
          const p = prev.get(k)!;
          path.unshift(p.edge);
          k = p.from;
        }
        return path;
      }
      queue.push(edge.to);
    }
  }
  return undefined;
}

export interface AddResult {
  edge: Edge;
  /** False if the edge already existed. */
  created: boolean;
}

/** Add one move (UCI, standard or chessops castling form) from a position. Throws if illegal. */
export function addMove(course: Course, fromKey: PositionKey, uci: string): AddResult {
  const pos = positionFromKey(fromKey);
  const move = moveFromUci(pos, uci);
  if (!move) throw new Error(`Illegal move ${uci} in ${fromKey}`);
  const { played } = playLegal(pos, move);
  const list = (course.edges[fromKey] ??= []);
  const existing = list.find((e) => e.uci === played.uci);
  if (existing) return { edge: existing, created: false };
  const edge: Edge = {
    uci: played.uci,
    san: played.san,
    to: played.to,
    note: '',
    tags: [],
    main: list.length === 0,
    order: list.reduce((m, e) => Math.max(m, e.order + 1), 0),
  };
  list.push(edge);
  touch(course);
  return { edge, created: true };
}

/** Add a sequence of UCI moves starting at `fromKey`. Returns the edges along the line. */
export function addLine(course: Course, fromKey: PositionKey, ucis: readonly string[]): AddResult[] {
  const results: AddResult[] = [];
  let key = fromKey;
  for (const uci of ucis) {
    const r = addMove(course, key, uci);
    results.push(r);
    key = r.edge.to;
  }
  return results;
}

export interface TraceStep {
  played: PlayedMove;
  /** The resulting position is in the book. */
  inBook: boolean;
  /** This move is itself a book edge from a book position. */
  bookEdge: boolean;
}

export interface Trace {
  steps: TraceStep[];
  /** The final position is in the book. */
  inBook: boolean;
  /** The final position is in the book but the line left the stored edges on the way. */
  transposed: boolean;
  /** Number of leading moves that stayed in the book; the rest are "out of book". */
  bookPlies: number;
  /** Key of the last in-book position along the line (the start key if none). */
  lastBookKey: PositionKey;
}

/**
 * Follow a line of UCI moves played on a board from `startKey` and work out
 * which positions are in the book. Used for the notes pane on row boards
 * ("transposed" badge, "Out of book after N moves").
 */
export function traceLine(
  course: Course,
  startKey: PositionKey,
  ucis: readonly string[],
  book = reachableKeys(course),
): Trace {
  let pos = positionFromKey(startKey);
  let key = startKey;
  let onEdges = book.has(startKey);
  let leftBook = !book.has(startKey);
  let bookPlies = 0;
  let lastBookKey = startKey;
  const steps: TraceStep[] = [];
  for (const uci of ucis) {
    const move = moveFromUci(pos, uci);
    if (!move) throw new Error(`Illegal move ${uci} in ${key}`);
    const r = playLegal(pos, move);
    const bookEdge = onEdges && !!getEdge(course, key, r.played.uci);
    onEdges = bookEdge;
    const inBook = book.has(r.played.to);
    if (!inBook) leftBook = true;
    if (!leftBook) bookPlies++;
    if (inBook) lastBookKey = r.played.to;
    steps.push({ played: r.played, inBook, bookEdge });
    pos = r.pos;
    key = r.played.to;
  }
  const inBook = book.has(key);
  return { steps, inBook, transposed: inBook && !onEdges, bookPlies, lastBookKey };
}

/** A position along a line, with a label for the move that reached it (e.g. "2. c4"). */
export interface LineStop {
  key: PositionKey;
  label: string;
}

export interface LineNote extends LineStop {
  note: string;
}

/**
 * The position notes along a line, oldest first (the "story" above a row's position note).
 * Positions without a note are skipped, as are repeats and `exclude` (the position whose
 * note is shown below the story), so a note never appears twice.
 */
export function lineNotes(course: Course, stops: readonly LineStop[], exclude?: PositionKey): LineNote[] {
  const seen = new Set<PositionKey>(exclude ? [exclude] : []);
  const out: LineNote[] = [];
  for (const stop of stops) {
    if (seen.has(stop.key)) continue;
    seen.add(stop.key);
    const note = course.positions[stop.key]?.note;
    if (note?.trim()) out.push({ ...stop, note });
  }
  return out;
}

function cleanTags(tags: readonly string[]): string[] {
  const out: string[] = [];
  for (const t of tags) {
    const tag = t.trim();
    if (tag && !out.includes(tag)) out.push(tag);
  }
  return out;
}

function updatePosition(course: Course, key: PositionKey, patch: Partial<Pick<PositionData, 'note' | 'tags'>>): void {
  const cur = course.positions[key] ?? { note: '', tags: [], updatedAt: '' };
  const next: PositionData = { ...cur, ...patch, updatedAt: nowIso() };
  if (!next.note.trim() && next.tags.length === 0) delete course.positions[key];
  else course.positions[key] = next;
  touch(course);
}

export function getPosition(course: Course, key: PositionKey): PositionData | undefined {
  return course.positions[key];
}

export function setPositionNote(course: Course, key: PositionKey, note: string): void {
  updatePosition(course, key, { note: note.trimEnd() });
}

export function setPositionTags(course: Course, key: PositionKey, tags: readonly string[]): void {
  updatePosition(course, key, { tags: cleanTags(tags) });
}

function requireEdge(course: Course, fromKey: PositionKey, uci: string): Edge {
  const edge = getEdge(course, fromKey, uci);
  if (!edge) throw new Error(`No edge ${uci} from ${fromKey}`);
  return edge;
}

export function setEdgeNote(course: Course, fromKey: PositionKey, uci: string, note: string): void {
  requireEdge(course, fromKey, uci).note = note.trimEnd();
  touch(course);
}

export function setEdgeTags(course: Course, fromKey: PositionKey, uci: string, tags: readonly string[]): void {
  requireEdge(course, fromKey, uci).tags = cleanTags(tags);
  touch(course);
}

/** Make `uci` the main move from `fromKey`; the others become alternatives. */
export function setMainMove(course: Course, fromKey: PositionKey, uci: string): void {
  requireEdge(course, fromKey, uci);
  for (const e of course.edges[fromKey] ?? []) e.main = e.uci === uci;
  touch(course);
}

/** Move an edge to a new place in book order. */
export function reorderEdge(course: Course, fromKey: PositionKey, uci: string, newIndex: number): void {
  const list = edgesFrom(course, fromKey);
  const i = list.findIndex((e) => e.uci === uci);
  if (i < 0) throw new Error(`No edge ${uci} from ${fromKey}`);
  const [edge] = list.splice(i, 1);
  list.splice(Math.max(0, Math.min(newIndex, list.length)), 0, edge!);
  list.forEach((e, idx) => (e.order = idx));
  touch(course);
}

export interface DeleteResult {
  /** Positions that became unreachable and were removed (with their edges and notes). */
  removedKeys: PositionKey[];
}

/**
 * Delete a move and everything that is only reachable through it. Positions still
 * reachable another way are kept. If the deleted edge was the main move, the
 * first remaining edge becomes main.
 */
export function deleteEdge(course: Course, fromKey: PositionKey, uci: string): DeleteResult {
  const list = course.edges[fromKey];
  const i = list?.findIndex((e) => e.uci === uci) ?? -1;
  if (!list || i < 0) throw new Error(`No edge ${uci} from ${fromKey}`);
  const before = reachableKeys(course);
  const [removed] = list.splice(i, 1);
  if (list.length === 0) delete course.edges[fromKey];
  else if (removed!.main) {
    const first = [...list].sort((a, b) => a.order - b.order)[0]!;
    first.main = true;
  }
  const after = prune(course);
  touch(course);
  return { removedKeys: [...before].filter((k) => !after.has(k)) };
}

/**
 * Remove edges, notes and analyses of positions no longer reachable from the
 * root. Returns the set of reachable keys.
 */
export function prune(course: Course): Set<PositionKey> {
  const book = reachableKeys(course);
  for (const key of Object.keys(course.edges)) if (!book.has(key)) delete course.edges[key];
  for (const key of Object.keys(course.positions)) if (!book.has(key)) delete course.positions[key];
  course.analyses = course.analyses.filter((a) => book.has(a.fromKey));
  return book;
}

/** Number of positions in the book (root included). */
export function positionCount(course: Course): number {
  return reachableKeys(course).size;
}

/** Make a copy with a new id and title. */
export function duplicateCourse(course: Course, title = `${course.title} (copy)`): Course {
  const copy = cloneCourse(course);
  const ts = nowIso();
  copy.id = newId();
  copy.title = title;
  copy.createdAt = ts;
  copy.updatedAt = ts;
  return copy;
}

/**
 * A copy with the moves only: every position and move note removed, and the saved analyses
 * (which hold text too). Moves, main moves, tags and the cover stay, so you can write your
 * own notes on the same repertoire.
 */
export function duplicateWithoutNotes(course: Course, title = `${course.title} (moves only)`): Course {
  const copy = duplicateCourse(course, title);
  for (const [key, p] of Object.entries(copy.positions)) {
    if (p.tags.length) copy.positions[key] = { ...p, note: '', updatedAt: copy.updatedAt };
    else delete copy.positions[key];
  }
  for (const edges of Object.values(copy.edges)) {
    for (const e of edges) e.note = '';
  }
  copy.analyses = [];
  return copy;
}

export interface ResolvedPath {
  /**
   * The moves followed from the root: book edges, or transposition edges (legal
   * moves into another book position). Stops at the first move that is neither.
   */
  edges: Edge[];
  /** keys[0] is the root; keys[i + 1] is the position after edges[i]. */
  keys: PositionKey[];
}

/**
 * Follow a list of UCI moves from the root (e.g. the anchor path in the URL).
 * Keeps the user's own move order even where it differs from the stored one.
 */
export function resolvePath(course: Course, ucis: readonly string[], book = reachableKeys(course)): ResolvedPath {
  const keys = [rootKey(course)];
  const edges: Edge[] = [];
  for (const uci of ucis) {
    const from = keys[keys.length - 1]!;
    const edge = getEdge(course, from, uci) ?? transpositionEdge(course, from, uci, book);
    if (!edge) break;
    edges.push(edge);
    keys.push(edge.to);
  }
  return { edges, keys };
}

/** The move as a transposition edge, if it is legal and leads into the book. */
export function transpositionEdge(
  course: Course,
  fromKey: PositionKey,
  uci: string,
  book = reachableKeys(course),
): TranspositionEdge | undefined {
  const pos = positionFromKey(fromKey);
  const move = moveFromUci(pos, uci);
  if (!move) return undefined;
  const { played } = playLegal(pos, move);
  if (!book.has(played.to)) return undefined;
  return { ...played, note: '', tags: [], main: false, order: Number.MAX_SAFE_INTEGER, transposition: true };
}

/**
 * Legal moves from `key` that are not stored as edges but lead into a position
 * the course covers (it is reached by another move order). Sorted so that
 * positions with more prepared continuations come first.
 */
export function transpositionMoves(
  course: Course,
  key: PositionKey,
  book = reachableKeys(course),
): TranspositionEdge[] {
  const pos = positionFromKey(key);
  const stored = new Set((course.edges[key] ?? []).map((e) => e.uci));
  const out: TranspositionEdge[] = [];
  for (const [from, dests] of pos.allDests()) {
    for (const to of dests) {
      // Promotions can only transpose as a queen in practice; keep one per square pair.
      const piece = pos.board.get(from);
      const promo = piece?.role === 'pawn' && (to >> 3 === 7 || to >> 3 === 0) ? 'queen' : undefined;
      const { played } = playLegal(pos, promo ? { from, to, promotion: promo } : { from, to });
      if (stored.has(played.uci) || !book.has(played.to) || played.to === key) continue;
      if (out.some((e) => e.uci === played.uci)) continue; // castling appears as two dests
      out.push({ ...played, note: '', tags: [], main: false, order: 0, transposition: true });
    }
  }
  const depth = (k: PositionKey) => course.edges[k]?.length ?? 0;
  out.sort((a, b) => depth(b.to) - depth(a.to) || a.san.localeCompare(b.san));
  out.forEach((e, i) => (e.order = 1_000_000 + i));
  return out;
}

/**
 * The repertoire move to auto-advance through after advancing to `key`: the
 * main (or only) book move, if the repertoire side is to move there.
 */
export function autoAdvanceEdge(course: Course, key: PositionKey): Edge | undefined {
  const turn = key.split(' ')[1] === 'b' ? 'black' : 'white';
  if (turn !== course.side) return undefined;
  return mainEdge(course, key);
}

/** Lichess analysis board URL for a position. */
export function lichessAnalysisUrl(key: PositionKey): string {
  return `https://lichess.org/analysis/${key.replace(/ /g, '_')}_0_1`;
}

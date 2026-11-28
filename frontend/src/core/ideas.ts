/**
 * Idea notes (SPEC §3.6): standalone Markdown notes such as "Minority attack".
 * Any note can link to one with [[Title]] or [[Title|label]]; the idea shows
 * backlinks to every position and idea that references it. Also: full-text
 * search across course notes, tags and ideas.
 */
import { formatSanLine, plyOf } from './moves';
import { edgesMainFirst, rootLine } from './course';
import { positionKey as positionKeyOf, type PositionKey } from './fen-key';
import type { Course } from './types';

export interface Idea {
  id: string;
  title: string;
  /** Markdown, may contain [[wikilinks]]. */
  body: string;
  createdAt: string;
  /** Edit time; the later edit wins when syncing. */
  updatedAt: string;
  /** Tombstone (kept so the deletion reaches other devices). */
  deleted?: boolean;
}

const WIKILINK = /\[\[([^\][|]+)(?:\|([^\][]+))?\]\]/g;

/** Titles match case-insensitively, ignoring extra spaces. */
export function normalizeTitle(title: string): string {
  return title.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** The idea titles linked from a text (normalised, unique, in order). */
export function wikilinks(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(WIKILINK)) {
    const t = normalizeTitle(m[1]!);
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

export function findIdea(ideas: readonly Idea[], title: string): Idea | undefined {
  const t = normalizeTitle(title);
  return ideas.find((i) => !i.deleted && normalizeTitle(i.title) === t);
}

/** Where a course text lives. */
export type NoteRef =
  | {
      kind: 'position';
      courseId: string;
      courseTitle: string;
      key: PositionKey;
      path: string[];
      line: string;
      text: string;
    }
  | {
      kind: 'move';
      courseId: string;
      courseTitle: string;
      key: PositionKey;
      path: string[];
      line: string;
      text: string;
      san: string;
    }
  | { kind: 'idea'; idea: Idea; text: string };

/** A note before its line is looked up (cheap to produce for every note). */
type RawNote =
  | { kind: 'position' | 'move'; course: Course; key: PositionKey; text: string; tags: string[]; san?: string }
  | { kind: 'idea'; idea: Idea; text: string; tags?: undefined };

interface PathIndex {
  prev: Map<PositionKey, { from: PositionKey; uci: string; san: string }>;
  root: PositionKey;
  rootSans: string[];
  startPly: number;
}

/** Shortest (main-first) line to every book position, from one breadth-first pass; cached per course object. */
const indexes = new WeakMap<Course, PathIndex>();
function pathIndex(course: Course): PathIndex {
  let idx = indexes.get(course);
  if (idx) return idx;
  const rl = rootLine(course);
  const root = positionKeyOf(rl.pos);
  const prev = new Map<PositionKey, { from: PositionKey; uci: string; san: string }>();
  const seen = new Set([root]);
  const queue = [root];
  while (queue.length) {
    const key = queue.shift()!;
    for (const e of edgesMainFirst(course, key)) {
      if (seen.has(e.to)) continue;
      seen.add(e.to);
      prev.set(e.to, { from: key, uci: e.uci, san: e.san });
      queue.push(e.to);
    }
  }
  const rootSans = rl.moves.map((m) => m.san);
  idx = { prev, root, rootSans, startPly: plyOf(rl.pos) - rootSans.length };
  indexes.set(course, idx);
  return idx;
}

/** Path (UCI moves from the root) and numbered line of a book position, or undefined. */
function locate(course: Course, key: PositionKey): { path: string[]; line: string } | undefined {
  const idx = pathIndex(course);
  const ucis: string[] = [];
  const sans: string[] = [];
  let k = key;
  while (k !== idx.root) {
    const p = idx.prev.get(k);
    if (!p) return undefined;
    ucis.unshift(p.uci);
    sans.unshift(p.san);
    k = p.from;
  }
  return { path: ucis, line: formatSanLine([...idx.rootSans, ...sans], idx.startPly) || 'Start' };
}

function* rawNotes(courses: readonly Course[], ideas: readonly Idea[]): Generator<RawNote> {
  for (const course of courses) {
    for (const [key, pos] of Object.entries(course.positions)) {
      if (pos.note || pos.tags.length) yield { kind: 'position', course, key, text: pos.note, tags: pos.tags };
    }
    for (const edges of Object.values(course.edges)) {
      for (const e of edges) {
        if (e.note || e.tags.length) yield { kind: 'move', course, key: e.to, text: e.note, tags: e.tags, san: e.san };
      }
    }
  }
  for (const idea of ideas) if (!idea.deleted) yield { kind: 'idea', idea, text: idea.body };
}

/** Resolve a raw note into a NoteRef (looks up its line); undefined if it is no longer in the book. */
function toRef(n: RawNote): NoteRef | undefined {
  if (n.kind === 'idea') return n;
  const where = locate(n.course, n.key);
  if (!where) return undefined;
  const base = { courseId: n.course.id, courseTitle: n.course.title, key: n.key, ...where, text: n.text };
  return n.kind === 'move' ? { kind: 'move', ...base, san: n.san ?? '' } : { kind: 'position', ...base };
}

/** Notes that link to the idea titled `title`. */
export function backlinks(title: string, courses: readonly Course[], ideas: readonly Idea[]): NoteRef[] {
  const t = normalizeTitle(title);
  const out: NoteRef[] = [];
  for (const n of rawNotes(courses, ideas)) {
    if (n.kind === 'idea' && normalizeTitle(n.idea.title) === t) continue;
    if (!n.text.includes('[[') || !wikilinks(n.text).includes(t)) continue;
    const ref = toRef(n);
    if (ref) out.push(ref);
  }
  return out;
}

export interface SearchHit {
  ref: NoteRef;
  /** Text around the first match, with the match marked by « ». */
  snippet: string;
  /** Matched a tag (for "#tag" queries) rather than text. */
  tag?: string;
  score: number;
}

/** A short excerpt around `index` (match length `len`), match wrapped in « ». */
export function snippet(text: string, index: number, len: number, radius = 60): string {
  const flat = text.replace(/\s+/g, ' ');
  const start = Math.max(0, index - radius);
  const end = Math.min(flat.length, index + len + radius);
  return (
    (start > 0 ? '…' : '') +
    flat.slice(start, index) +
    '«' +
    flat.slice(index, index + len) +
    '»' +
    flat.slice(index + len, end) +
    (end < flat.length ? '…' : '')
  );
}

/**
 * Search all notes. Words must all occur (any order, case-insensitive); a
 * query starting with # finds positions and moves with that tag. Ideas whose
 * title contains query words rank first, then notes with more matches.
 */
export function search(query: string, courses: readonly Course[], ideas: readonly Idea[], limit = 200): SearchHit[] {
  const q = query.trim();
  if (!q) return [];
  const found: { n: RawNote; snippet: string; tag?: string; score: number }[] = [];
  if (q.startsWith('#')) {
    const tag = q.slice(1).trim().toLowerCase();
    if (!tag) return [];
    for (const n of rawNotes(courses, ideas)) {
      const t = n.tags?.find((x) => x.toLowerCase().includes(tag));
      if (t)
        found.push({
          n,
          tag: t,
          snippet: n.text ? snippet(n.text, 0, 0).replace('«»', '') : '',
          score: t.toLowerCase() === tag ? 2 : 1,
        });
    }
  } else {
    const words = q.toLowerCase().split(/\s+/);
    for (const n of rawNotes(courses, ideas)) {
      const hay = (n.kind === 'idea' ? `${n.idea.title}\n${n.text}` : n.text).replace(/\s+/g, ' ');
      const lower = hay.toLowerCase();
      if (!words.every((w) => lower.includes(w))) continue;
      const first = lower.indexOf(words[0]!);
      let score = words.reduce((s, w) => s + lower.split(w).length - 1, 0);
      // Words in an idea's title count far more than words in a note body.
      if (n.kind === 'idea') score += 50 * words.filter((w) => n.idea.title.toLowerCase().includes(w)).length;
      found.push({ n, snippet: snippet(hay, first, words[0]!.length), score });
    }
  }
  // Only the hits that are shown get their line looked up.
  const hits: SearchHit[] = [];
  for (const f of found.sort((a, b) => b.score - a.score)) {
    if (hits.length >= limit) break;
    const ref = toRef(f.n);
    if (ref) hits.push({ ref, snippet: f.snippet, score: f.score, ...(f.tag ? { tag: f.tag } : {}) });
  }
  return hits;
}

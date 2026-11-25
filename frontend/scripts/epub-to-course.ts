/**
 * Convert an unzipped chess-book EPUB (New in Chess / Calibre layout) that you
 * own into a .chessrep.json course for personal use.
 *
 *   unzip book.epub -d /tmp/book
 *   npx tsx scripts/epub-to-course.ts /tmp/book out.chessrep.json --title "Book" --side white --root "1.d4"
 *
 * Layout this understands (one HTML file per chapter):
 *   p.chap       chapter title
 *   p.block1     a line heading, optionally labelled "A)", "A1)", "B2a)", "1.1)"; the
 *                label's prefix names the line it branches from (A11 → A1 → A → chapter)
 *   p.block      main-line moves continuing the current line
 *   p.tablepara  commentary; "1) …" paragraphs are sub-variations. Move sequences in
 *                prose (with PGN-style nested parentheses) are added to the course too,
 *                except continuations after a repertoire move marked ? or ?!.
 *
 * Commentary becomes the position note of the current main-line position;
 * numbered sub-variation paragraphs become the move note of their first move.
 * The output is personal: do not commit or share course files made from books.
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Position } from 'chessops/chess';
import { parseSan } from 'chessops/san';
import { addMove, createCourse, getEdge, reachableKeys, setEdgeNote, setPositionNote } from '../src/core/course';
import { serializeCourse } from '../src/core/course-file';
import { positionKey } from '../src/core/fen-key';
import { playLegal, startPosition } from '../src/core/moves';
import type { Course, Side } from '../src/core/types';

// ------------------------------------------------------------------ args

const [dir, out, ...rest] = process.argv.slice(2);
if (!dir || !out) {
  console.error(
    'usage: epub-to-course <unzipped-epub-dir> <out.chessrep.json> [--title T] [--side white|black] [--root "1.d4"]',
  );
  process.exit(1);
}
const opt = (name: string) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 ? rest[i + 1] : undefined;
};

// ------------------------------------------------------------------ html

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function htmlText(s: string): string {
  return s
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e: string) => {
      if (e[0] === '#')
        return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/[\u2002\u2003\u00a0]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

interface Para {
  cls: string;
  text: string;
}

function paragraphs(html: string): Para[] {
  return [...html.matchAll(/<p class="([^"]+)">([\s\S]*?)<\/p>/g)].map((m) => ({ cls: m[1]!, text: htmlText(m[2]!) }));
}

// ------------------------------------------------------------------ tokens

const FIGURINES: Record<string, string> = {
  '♔': 'K',
  '♕': 'Q',
  '♖': 'R',
  '♗': 'B',
  '♘': 'N',
  '♚': 'K',
  '♛': 'Q',
  '♜': 'R',
  '♝': 'B',
  '♞': 'N',
};
const SAN_RE = /^([KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](=?[QRBN])?|O-O-O|O-O)[+#]?$/;
const EVAL_RE = /^(±|∓|=|\+[-–−]|[-–−]\+|∞|⩲|⩱|□|N|\+\/[-–−=]|[-–−=]\/\+)$/;

interface SanText {
  san: string;
  dubious: boolean;
}

function readSan(raw: string): SanText | undefined {
  let s = raw.replace(/[♔♕♖♗♘♚♛♜♝♞]/g, (c) => FIGURINES[c]!);
  s = s.replace(/^0-0-0/, 'O-O-O').replace(/^0-0/, 'O-O');
  const ann = /([!?]+)$/.exec(s)?.[1] ?? '';
  s = s.slice(0, s.length - ann.length);
  if (!SAN_RE.test(s)) return undefined;
  return { san: s, dubious: ann.includes('?') };
}

type Token =
  | { t: 'move'; ply?: number; moves: SanText[] } // moves[1..] are "/" alternatives
  | { t: 'open' }
  | { t: 'close' }
  | { t: 'break' }
  | { t: 'neutral' };

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  const chunks = text
    .replace(/([()])/g, ' $1 ')
    .split(/\s+/)
    .filter(Boolean);
  let pendingPly: number | undefined;
  for (const chunk of chunks) {
    if (chunk === '(') {
      tokens.push({ t: 'open' });
      continue;
    }
    if (chunk === ')') {
      tokens.push({ t: 'close' });
      continue;
    }
    const punct = /[,;:.]+$/.exec(chunk)?.[0] ?? '';
    let body = chunk.slice(0, chunk.length - punct.length);
    // A bare move number ("9…") followed by the move in the next chunk.
    const bare = /^(\d+)(\.\.\.|…|\.)$/.exec(chunk);
    if (bare) {
      pendingPly = (Number(bare[1]) - 1) * 2 + (bare[2] === '.' ? 0 : 1);
      continue;
    }
    let ply = pendingPly;
    pendingPly = undefined;
    const numbered = /^(\d+)(\.\.\.|…|\.)(.+)$/.exec(body);
    if (numbered) {
      ply = (Number(numbered[1]) - 1) * 2 + (numbered[2] === '.' ? 0 : 1);
      body = numbered[3]!;
    }
    const parts = body.split('/').map((p) => p.replace(/^(\.\.\.|…)/, ''));
    const moves = parts.map(readSan);
    if (moves[0] && moves.every(Boolean)) {
      tokens.push(
        ply === undefined ? { t: 'move', moves: moves as SanText[] } : { t: 'move', ply, moves: moves as SanText[] },
      );
    } else if (EVAL_RE.test(body)) {
      tokens.push({ t: 'neutral' });
    } else {
      tokens.push({ t: 'break' });
    }
    if (punct) tokens.push({ t: 'break' });
  }
  return tokens;
}

// ------------------------------------------------------------------ lines

/** A path of positions from the start: hist[i] is the position after i plies. */
interface Step {
  pos: Position;
  key: string;
  /** Moves along this path up to here may be added to the course. */
  rec: boolean;
}
type Hist = Step[];

const START: Hist = [{ pos: startPosition(), key: positionKey(startPosition()), rec: true }];

const title = opt('title') ?? 'Imported book';
const side = (opt('side') === 'black' ? 'black' : 'white') as Side;
const course: Course = createCourse({ title, side, rootLine: opt('root') ?? '' });
const book = reachableKeys(course);

let added = 0;
const failures: string[] = [];

function play(h: Hist, san: SanText, prose: boolean): Hist | undefined {
  const from = h[h.length - 1]!;
  const move = parseSan(from.pos, san.san);
  if (!move) return undefined;
  const { pos, played } = playLegal(from.pos, move);
  const byRepertoire = from.pos.turn === side;
  const rec = from.rec && !(prose && byRepertoire && san.dubious);
  if (rec && book.has(from.key)) {
    if (addMove(course, from.key, played.uci).created) added++;
    book.add(played.to);
  }
  return [...h, { pos, key: played.to, rec }];
}

/** First history (in preference order) where `san` is legal at `ply`; tolerates a wrong "." / "…". */
function resolve(candidates: (Hist | undefined)[], ply: number, san: SanText): Hist | undefined {
  for (const p of [ply, ply % 2 === 0 ? ply + 1 : ply - 1]) {
    for (const h of candidates) {
      if (!h || h.length <= p) continue;
      const step = h[p]!;
      if (parseSan(step.pos, san.san)) return h.slice(0, p + 1).map((s, i) => (i === p ? { ...s, rec: true } : s));
    }
  }
  return undefined;
}

interface Ctx {
  /** Histories the first move may continue exactly (ply == end of history), in order. */
  exact: (Hist | undefined)[];
  /** Histories to search (at any ply) when no exact continuation fits. */
  generic: (Hist | undefined)[];
}

interface PlayResult {
  /** End of the last top-level sequence. */
  end: Hist | undefined;
  /** End of the first top-level sequence. */
  firstEnd: Hist | undefined;
  /** Index into ctx.exact the first move continued, or -1. */
  exactIndex: number;
  /** The first recorded move: [fromKey, uci]. */
  first?: [string, string];
  startsWithMove: boolean;
}

function findUci(from: string, to: string): string | undefined {
  return course.edges[from]?.find((e) => e.to === to)?.uci;
}

/** Play every move sequence in `text` (PGN-like: parentheses branch before the last move). */
function playText(text: string, ctx: Ctx, prose: boolean): PlayResult {
  const recent: Hist[] = [];
  const stack: (Hist | undefined)[] = [];
  let cursor: Hist | undefined;
  let adjacent = false;
  let first: [string, string] | undefined;
  let firstEnd: Hist | undefined;
  let lastTop: Hist | undefined;
  let exactIndex = -1;
  let sawMove = false;
  const tokens = tokenize(text);
  const startsWithMove = tokens[0]?.t === 'move';

  for (const tok of tokens) {
    switch (tok.t) {
      case 'open':
        stack.push(cursor);
        cursor = cursor && cursor.length > 1 ? cursor.slice(0, -1) : cursor;
        adjacent = false;
        break;
      case 'close':
        cursor = stack.length ? stack.pop() : cursor;
        adjacent = false;
        break;
      case 'break':
        if (stack.length === 0 && adjacent && !firstEnd) firstEnd = cursor;
        adjacent = false;
        break;
      case 'neutral':
        break;
      case 'move': {
        const [main, ...alts] = tok.moves;
        let base: Hist | undefined;
        if (tok.ply === undefined) {
          base = adjacent ? cursor : undefined;
        } else if (cursor && adjacent && cursor.length - 1 === tok.ply) {
          base = cursor;
        } else {
          if (!sawMove) {
            const i = ctx.exact.findIndex(
              (h) => h && h.length - 1 === tok.ply && parseSan(h[h.length - 1]!.pos, main!.san),
            );
            if (i >= 0) {
              base = ctx.exact[i];
              exactIndex = i;
            }
          }
          base ??= resolve([cursor, ...[...recent].reverse(), ...ctx.generic], tok.ply, main!);
        }
        const next = base ? play(base, main!, prose) : undefined;
        if (!next || !base) {
          if (tok.ply !== undefined) failures.push(`${tok.ply}:${main!.san} in “${text.slice(0, 90)}”`);
          cursor = undefined;
          adjacent = false;
          break;
        }
        if (!first) {
          const from = base[base.length - 1]!.key;
          const uci = findUci(from, next[next.length - 1]!.key);
          if (uci && next[next.length - 1]!.rec) first = [from, uci];
        }
        sawMove = true;
        for (const alt of alts) {
          const a = play(base, alt, prose);
          if (a) recent.push(a);
        }
        cursor = next;
        recent.push(next);
        adjacent = true;
        if (stack.length === 0) lastTop = next;
        break;
      }
    }
  }
  if (!firstEnd && lastTop) firstEnd = lastTop;
  return { end: lastTop, firstEnd, exactIndex, startsWithMove, ...(first ? { first } : {}) };
}

/** Does the paragraph say anything beyond moves? */
function hasProse(text: string): boolean {
  const words = text
    .replace(/\d+(\.\.\.|…|\.)\S*/g, ' ')
    .split(/\s+/)
    .filter((w) => /[a-zA-Z’']{3,}/.test(w) && !readSan(w.replace(/[,;:.()]+/g, '')));
  return words.length >= 2;
}

// ------------------------------------------------------------------ book walk

const LETTER_LABEL = /^([A-Z][0-9]*[a-z]?)\)\s*/;
const NUMBER_LABEL = /^(\d+(?:\.\d+)*)\)\s*/;
const files = readdirSync(join(dir, 'text'))
  .filter((f) => f.endsWith('.html'))
  .sort();

/** Edges that come from the book's main structure (kept main and listed first). */
const structural = new Set<string>();
let chapters = 0;

function appendPositionNote(key: string | undefined, text: string) {
  if (!key || !book.has(key)) return;
  const prev = course.positions[key]?.note ?? '';
  if (!prev.includes(text)) setPositionNote(course, key, prev ? `${prev}\n\n${text}` : text);
}

function appendEdgeNote([from, uci]: [string, string], text: string) {
  const prev = getEdge(course, from, uci)?.note ?? '';
  if (!prev.includes(text)) setEdgeNote(course, from, uci, prev ? `${prev}\n\n${text}` : text);
}

function markStructural(h: Hist | undefined, from = 0) {
  if (!h) return;
  for (let i = Math.max(1, from); i < h.length; i++) {
    const uci = findUci(h[i - 1]!.key, h[i]!.key);
    if (uci) structural.add(`${h[i - 1]!.key}|${uci}`);
  }
}

const tail = <T>(xs: T[], n = 60) => xs.slice(-n).reverse();

for (const file of files) {
  const paras = paragraphs(readFileSync(join(dir, 'text', file), 'utf8'));
  const chap = paras.find((p) => p.cls === 'chap');
  if (!chap) continue; // part introductions, preface, index…
  chapters++;
  const chapterNo = paras.find((p) => p.cls === 'part')?.text.replace(/^CHAPTER\s*/i, '') ?? '';
  const heading = `### Chapter ${chapterNo} · ${chap.text}`;
  const lines = new Map<string, Hist>(); // letter labels: A, A1, …
  const numbered = new Map<string, Hist>(); // numbered sub-lines: 1, 1.1, …
  let lastNumbered: string | undefined;
  const recent: Hist[] = [];
  let root: Hist | undefined;
  let current: Hist | undefined;
  let lastEnd: Hist | undefined;
  let headingDone = false;

  for (const p of paras) {
    const isBlock = p.cls === 'block' || p.cls === 'block1';
    const isProse = ['tablepara', 'indent', 'noindent', 'bull'].includes(p.cls);
    if (!(isBlock || isProse) || !p.text) continue;

    const letter = LETTER_LABEL.exec(p.text)?.[1];
    const number = letter ? undefined : NUMBER_LABEL.exec(p.text)?.[1];
    const body = p.text.replace(LETTER_LABEL, '').replace(NUMBER_LABEL, '');
    const others = [root, ...tail([...lines.values()]), START];

    if (isBlock && !number) {
      // Main structure. Headers may pack alternatives: "1.d4 c5/1…♘f6 2.♘f3 c5", "A) 2…e6 3.g3 b6 / B) 2…b6".
      const pieces = body.split(/\s+\/\s+|\s+(?=[A-Z]\)\s)/).map((x) => x.replace(LETTER_LABEL, ''));
      for (const piece of pieces) {
        const parent = letter ? (letter.length > 1 ? lines.get(letter.slice(0, -1)) : root) : undefined;
        const ctx: Ctx = letter
          ? { exact: [], generic: [parent, current, lastEnd, ...tail(recent), ...others] }
          : { exact: [current, lastEnd], generic: [current, lastEnd, ...tail(recent), ...others] };
        const r = playText(piece, ctx, false);
        if (!r.end) continue;
        markStructural(r.end);
        if (!root && r.end.length > 1) root = r.end;
        current = r.end;
        lastEnd = r.end;
        recent.push(r.end);
        if (letter) lines.set(letter, r.end);
      }
      lastNumbered = undefined;
      if (!headingDone && current) {
        appendPositionNote(current[current.length - 1]!.key, heading);
        headingDone = true;
      }
      continue;
    }

    // Commentary, numbered sub-variations, or main-line moves written as commentary.
    let ctx: Ctx;
    if (number) {
      const parentNo = number.includes('.') ? numbered.get(number.slice(0, number.lastIndexOf('.'))) : undefined;
      ctx = { exact: [], generic: [parentNo, current, lastEnd, ...tail(recent), ...others] };
    } else {
      const sub = lastNumbered ? numbered.get(lastNumbered) : undefined;
      ctx = { exact: [lastEnd, current], generic: [lastEnd, current, sub, ...tail(recent), ...others] };
    }
    const r = playText(body, ctx, !isBlock);
    if (r.end) {
      lastEnd = r.end;
      recent.push(r.end);
    }
    const continuesMain = !number && r.startsWithMove && r.firstEnd && ctx.exact[r.exactIndex] === current && current;
    if (number) {
      if (r.end) numbered.set(number, r.end);
      lastNumbered = number;
    } else if (lastNumbered && r.startsWithMove && r.end && !continuesMain) {
      numbered.set(lastNumbered, r.end);
    }
    if (continuesMain) {
      markStructural(r.firstEnd, current!.length);
      current = r.firstEnd;
    }
    if (!hasProse(body)) continue;
    if (continuesMain || (!r.startsWithMove && !number)) {
      appendPositionNote(current?.[current.length - 1]?.key, p.text);
    } else if (r.first) {
      appendEdgeNote(r.first, body);
    } else {
      appendPositionNote(current?.[current.length - 1]?.key, p.text);
    }
  }
}

// Keep the book's own moves main and first; prose-only alternatives follow.
for (const [from, list] of Object.entries(course.edges)) {
  const isStruct = (uci: string) => structural.has(`${from}|${uci}`);
  list.sort((a, b) => Number(isStruct(b.uci)) - Number(isStruct(a.uci)) || a.order - b.order);
  list.forEach((e, i) => (e.order = i));
  const mainStruct = list.find((e) => isStruct(e.uci));
  if (mainStruct) list.forEach((e) => (e.main = e === mainStruct));
}

writeFileSync(out, serializeCourse(course));
const positions = reachableKeys(course).size;
const withNotes = Object.keys(course.positions).length;
const edgeNotes = Object.values(course.edges)
  .flat()
  .filter((e) => e.note).length;
console.log(`chapters: ${chapters}`);
console.log(`moves added: ${added}, positions: ${positions}, position notes: ${withNotes}, move notes: ${edgeNotes}`);
console.log(`unresolved numbered moves: ${failures.length}`);
for (const f of failures.slice(0, 40)) console.log('  ' + f);
console.log(`written: ${out}`);

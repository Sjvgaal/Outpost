/**
 * PGN import and export of courses (SPEC §4.2).
 *
 * Export walks the graph from the root, main moves first, into nested variations.
 *  - The position note becomes a comment on the move that reaches the position.
 *  - The move (edge) note becomes a comment starting with `[%move]`.
 *  - The position tag `critical` becomes NAG $5 (!?); other tags go in `[%tags a,b]`.
 *  - A move into a position already written out elsewhere ends its branch with
 *    "transposes to …" (this also handles cycles).
 *
 * Import merges every variation into the graph. Plain comments become position
 * notes; `[%move]` comments and comments before a variation's first move become
 * move notes. Moves before the game reaches the course's book are skipped.
 */
import {
  ChildNode,
  defaultGame,
  emptyHeaders,
  makePgn,
  parseComment,
  parsePgn,
  startingPosition,
  type Game,
  type Node,
  type PgnNodeData,
} from 'chessops/pgn';
import { parseSan } from 'chessops/san';
import { makeFen } from 'chessops/fen';
import type { Position } from 'chessops/chess';
import { positionKey, type PositionKey } from './fen-key';
import { formatSanLine, playLegal, plyOf } from './moves';
import {
  addMove,
  createCourse,
  edgesMainFirst,
  reachableKeys,
  rootLine,
  setEdgeNote,
  setEdgeTags,
  setPositionNote,
  setPositionTags,
} from './course';
import type { Course, Side } from './types';

const NAG_INTERESTING = 5; // !?
const CRITICAL = 'critical';
const MOVE_MARK = '[%move]';
const TRANSPOSES = 'transposes to ';

// ---------------------------------------------------------------- export

function tagsCommand(tags: readonly string[]): string {
  return tags.length ? `[%tags ${tags.join(',')}]` : '';
}

function positionComment(course: Course, key: PositionKey): { comment?: string; nags: number[] } {
  const p = course.positions[key];
  if (!p) return { nags: [] };
  const nags = p.tags.includes(CRITICAL) ? [NAG_INTERESTING] : [];
  const text = [tagsCommand(p.tags.filter((t) => t !== CRITICAL)), p.note].filter(Boolean).join(' ');
  return text ? { comment: text, nags } : { nags };
}

export function exportPgn(course: Course): string {
  const headers = emptyHeaders();
  headers.set('Event', course.title);
  headers.set('Result', '*');
  headers.set('Orientation', course.side);
  if (course.rootFen) {
    headers.set('SetUp', '1');
    headers.set('FEN', course.rootFen);
  }
  const game: Game<PgnNodeData> = { headers, moves: defaultGame<PgnNodeData>().moves };

  // Root moves as a plain prefix.
  const { pos: rootPos, moves: prefix } = rootLine(course);
  const startPly = plyOf(rootPos) - prefix.length;
  let tail: Node<PgnNodeData> = game.moves;
  for (const m of prefix) {
    const child = new ChildNode<PgnNodeData>({ san: m.san });
    tail.children.push(child);
    tail = child;
  }
  const root = positionKey(rootPos);
  const rootNote = positionComment(course, root);
  if (tail === game.moves) {
    if (rootNote.comment) game.comments = [rootNote.comment];
  } else {
    const data = (tail as ChildNode<PgnNodeData>).data;
    if (rootNote.comment) data.comments = [rootNote.comment];
    if (rootNote.nags.length) data.nags = rootNote.nags;
  }

  // Each position is written out (notes + continuation) once, under the edge
  // that reaches it by the shortest main-first line. Every other edge into it
  // ends its branch with "transposes to …". This also stops cycles.
  const owner = new Map<PositionKey, string>();
  const lineOf = new Map<PositionKey, string[]>([[root, prefix.map((m) => m.san)]]);
  const queue = [root];
  while (queue.length) {
    const key = queue.shift()!;
    for (const e of edgesMainFirst(course, key)) {
      if (e.to === root || owner.has(e.to)) continue;
      owner.set(e.to, `${key}|${e.uci}`);
      lineOf.set(e.to, [...lineOf.get(key)!, e.san]);
      queue.push(e.to);
    }
  }

  const build = (parent: Node<PgnNodeData>, key: PositionKey): void => {
    for (const edge of edgesMainFirst(course, key)) {
      const data: PgnNodeData = { san: edge.san };
      const comments: string[] = [];
      if (edge.note || edge.tags.length) {
        comments.push([MOVE_MARK, tagsCommand(edge.tags), edge.note].filter(Boolean).join(' '));
      }
      const owns = owner.get(edge.to) === `${key}|${edge.uci}`;
      if (owns) {
        const pc = positionComment(course, edge.to);
        if (pc.comment) comments.push(pc.comment);
        if (pc.nags.length) data.nags = pc.nags;
      } else {
        const line = formatSanLine(lineOf.get(edge.to)!, startPly);
        comments.push(TRANSPOSES + (line || 'the start position'));
      }
      if (comments.length) data.comments = comments;
      const child = new ChildNode<PgnNodeData>(data);
      parent.children.push(child);
      if (owns) build(child, edge.to);
    }
  };
  build(tail, root);
  return makePgn(game);
}

// ---------------------------------------------------------------- import

export interface PgnImportResult {
  games: number;
  /** Games that never reached a position in the course's book. */
  skippedGames: number;
  movesAdded: number;
  warnings: string[];
}

interface ParsedComment {
  target: 'edge' | 'position' | 'skip';
  text: string;
  tags: string[];
}

function readComment(raw: string, defaultTarget: 'edge' | 'position'): ParsedComment {
  let text = raw.trim();
  if (text.toLowerCase().startsWith(TRANSPOSES)) return { target: 'skip', text: '', tags: [] };
  let target = defaultTarget;
  if (text.startsWith(MOVE_MARK)) {
    target = 'edge';
    text = text.slice(MOVE_MARK.length);
  }
  const tags: string[] = [];
  text = text.replace(/\[%tags\s+([^\]]*)\]/g, (_, list: string) => {
    tags.push(
      ...list
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
    );
    return '';
  });
  // Drop engine/clock/arrow commands from foreign PGNs; keep the prose. chessops knows
  // %clk, %eval, %cal and %csl; others (ChessBase's %evp evaluation graph, %emt, %mdl, …)
  // would otherwise end up as numbers in a note.
  text = parseComment(text)
    .text.replace(/\[%[a-z]\w*(?:\s[^\]]*)?\]/gi, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
  return { target, text, tags };
}

function mergeText(existing: string, add: string): string {
  if (!add) return existing;
  if (!existing) return add;
  if (existing.includes(add)) return existing;
  return `${existing}\n\n${add}`;
}

function mergeTags(existing: readonly string[], add: readonly string[]): string[] {
  return [...existing, ...add.filter((t) => !existing.includes(t))];
}

function applyPositionNote(course: Course, key: PositionKey, text: string, tags: readonly string[]): void {
  const cur = course.positions[key];
  if (text) setPositionNote(course, key, mergeText(cur?.note ?? '', text));
  if (tags.length) setPositionTags(course, key, mergeTags(course.positions[key]?.tags ?? [], tags));
}

/** Merge all games and variations of a PGN into `course`. */
export function importPgnInto(course: Course, pgn: string): PgnImportResult {
  const result: PgnImportResult = { games: 0, skippedGames: 0, movesAdded: 0, warnings: [] };
  const book = reachableKeys(course);
  const games = parsePgn(pgn);
  for (const game of games) {
    result.games++;
    const label =
      game.headers.get('Event') && game.headers.get('Event') !== '?'
        ? `"${game.headers.get('Event')}"`
        : `game ${result.games}`;
    const start = startingPosition(game.headers);
    if (start.isErr) {
      result.warnings.push(`Skipped ${label}: invalid start position (${start.error.message})`);
      result.skippedGames++;
      continue;
    }
    let touchedBook = false;
    const startKey = positionKey(start.value);
    if (book.has(startKey)) {
      touchedBook = true;
      for (const c of game.comments ?? []) {
        const pc = readComment(c, 'position');
        if (pc.target !== 'skip') applyPositionNote(course, startKey, pc.text, pc.tags);
      }
    }

    const walk = (node: Node<PgnNodeData>, pos: Position, key: PositionKey, ply: number): void => {
      node.children.forEach((child) => {
        const move = parseSan(pos, child.data.san);
        if (!move) {
          result.warnings.push(
            `${label}: illegal move ${formatSanLine([child.data.san], ply)} in ${makeFen(pos.toSetup())}; variation skipped`,
          );
          return;
        }
        const { pos: next, played } = playLegal(pos, move);
        if (book.has(key)) {
          touchedBook = true;
          const r = addMove(course, key, played.uci);
          if (r.created) result.movesAdded++;
          book.add(played.to);
          const edgeTexts: string[] = [];
          const edgeTags: string[] = [];
          const posTags: string[] = (child.data.nags ?? []).includes(NAG_INTERESTING) ? [CRITICAL] : [];
          const posTexts: string[] = [];
          for (const c of child.data.startingComments ?? []) {
            const pc = readComment(c, 'edge');
            if (pc.target === 'skip') continue;
            (pc.target === 'edge' ? edgeTexts : posTexts).push(pc.text);
            (pc.target === 'edge' ? edgeTags : posTags).push(...pc.tags);
          }
          for (const c of child.data.comments ?? []) {
            const pc = readComment(c, 'position');
            if (pc.target === 'skip') continue;
            (pc.target === 'edge' ? edgeTexts : posTexts).push(pc.text);
            (pc.target === 'edge' ? edgeTags : posTags).push(...pc.tags);
          }
          const edgeText = edgeTexts.filter(Boolean).join('\n\n');
          if (edgeText) setEdgeNote(course, key, played.uci, mergeText(r.edge.note, edgeText));
          if (edgeTags.length) setEdgeTags(course, key, played.uci, mergeTags(r.edge.tags, edgeTags));
          applyPositionNote(course, played.to, posTexts.filter(Boolean).join('\n\n'), posTags);
        }
        walk(child, next, played.to, ply + 1);
      });
    };
    walk(game.moves, start.value, startKey, plyOf(start.value));
    if (!touchedBook) {
      result.skippedGames++;
      result.warnings.push(`Skipped ${label}: it never reaches a position in this course`);
    }
  }
  return result;
}

export interface NewCourseFromPgnOptions {
  title?: string;
  /** Defaults to the PGN's [Orientation] header, else white. */
  side?: Side;
}

/** Create a course from a PGN. The root is the start position (or the first game's [FEN]). */
export function courseFromPgn(
  pgn: string,
  opts: NewCourseFromPgnOptions = {},
): { course: Course; result: PgnImportResult } {
  const first = parsePgn(pgn)[0];
  if (!first) throw new Error('No games found in the PGN');
  const event = first.headers.get('Event');
  const orientation = first.headers.get('Orientation');
  const fen = first.headers.get('FEN');
  const course = createCourse({
    title: opts.title ?? (event && event !== '?' ? event : 'Imported course'),
    side: opts.side ?? (orientation === 'black' ? 'black' : 'white'),
    ...(fen ? { rootFen: fen } : {}),
  });
  const result = importPgnInto(course, pgn);
  return { course, result };
}

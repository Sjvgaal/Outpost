/**
 * Opening trees: what was played from each position in a set of games (yours, or a scouted
 * player's), with results from that player's point of view.
 *
 * The tree is keyed by position (normalised FEN key, as everywhere in Outpost), so games that
 * reach a position by different move orders count together. Build it in chunks with
 * `addToTree` (the page yields between chunks), then read positions with `treeMoves`.
 */
import { parseSan } from 'chessops/san';
import { positionFromKey, positionKey, type PositionKey } from './fen-key';
import { moveFromUci, playLegal, startPosition, uciOf } from './moves';
import { addGame, emptyResults, type GameRecord, type Results } from './games';
import { edgesFrom, transpositionMoves } from './course';
import type { ExplorerData, ExplorerMove } from './explorer';
import type { Course } from './types';

/** How deep into each game the tree goes. */
export const TREE_PLIES = 40;

export interface TreeMove extends Results {
  /** Standard UCI (castling as e1g1). */
  uci: string;
  san: string;
  to: PositionKey;
  /** When it was last played (ISO). */
  last: string;
}

export interface TreePosition extends Results {
  moves: Map<string, TreeMove>;
}

export type GameTree = Map<PositionKey, TreePosition>;

export const newTree = (): GameTree => new Map();

/** Add games to the tree (results from each game's `myColor` side). */
export function addToTree(tree: GameTree, games: readonly GameRecord[], plies = TREE_PLIES): void {
  for (const g of games) {
    const pos = startPosition();
    let key = positionKey(pos);
    const visited = new Set<PositionKey>();
    const sans = g.moves ? g.moves.split(' ') : [];
    for (let i = 0; i <= Math.min(plies, sans.length); i++) {
      let node = tree.get(key);
      if (!node) tree.set(key, (node = { ...emptyResults(), moves: new Map() }));
      // A game that repeats a position counts there once.
      const first = !visited.has(key);
      visited.add(key);
      if (first) addGame(node, g);
      if (i === Math.min(plies, sans.length)) break;
      const move = parseSan(pos, sans[i]!);
      if (!move) break;
      const uci = uciOf(pos, move);
      const san = sans[i]!.replace(/[!?]+$/, '');
      pos.play(move);
      const to = positionKey(pos);
      if (first) {
        let m = node.moves.get(uci);
        if (!m) node.moves.set(uci, (m = { ...emptyResults(), uci, san, to, last: g.playedAt }));
        addGame(m, g);
        if (g.playedAt > m.last) m.last = g.playedAt;
      }
      key = to;
    }
  }
}

/** The moves played from a position, most played first. */
export function treeMoves(tree: GameTree, key: PositionKey): TreeMove[] {
  return [...(tree.get(key)?.moves.values() ?? [])].sort((a, b) => b.games - a.games || a.san.localeCompare(b.san));
}

// ---------------------------------------------------------------- course tree

/** One move from a position in a course tree: from the course, your games, or the explorer. */
export interface CourseTreeRow {
  uci: string;
  san: string;
  to: PositionKey;
  /** Stored in the course from this position. */
  book: boolean;
  main: boolean;
  /** Not stored here, but leads into a position the course covers. */
  transposition: boolean;
  /** Your games with this move. */
  mine?: TreeMove;
  /** Share of explorer games (0–1) and the explorer move. */
  share?: number;
  explorer?: ExplorerMove;
}

/** Popular explorer moves the course lacks are shown when at least this share plays them. */
const GAP_SHARE = 0.05;
const GAP_COUNT = 5;

/**
 * The rows of a course tree at `key`: the course's moves (main first, then by popularity),
 * transpositions into the book, then moves from your games or popular on Lichess that the
 * course does not have.
 */
export function courseTreeRows(
  course: Course,
  key: PositionKey,
  book: ReadonlySet<PositionKey>,
  tree?: GameTree,
  explorer?: ExplorerData,
): CourseTreeRow[] {
  const rows = new Map<string, CourseTreeRow>();
  const mine = tree?.get(key)?.moves;
  const ex = new Map((explorer?.moves ?? []).map((m) => [m.uci, m]));
  const extra = (uci: string) => {
    const e = ex.get(uci);
    return {
      ...(mine?.get(uci) ? { mine: mine.get(uci) } : {}),
      ...(e && explorer?.total ? { explorer: e, share: e.total / explorer.total } : {}),
    };
  };
  for (const e of edgesFrom(course, key)) {
    rows.set(e.uci, {
      uci: e.uci,
      san: e.san,
      to: e.to,
      book: true,
      main: e.main,
      transposition: false,
      ...extra(e.uci),
    });
  }
  for (const e of transpositionMoves(course, key, book as Set<PositionKey>)) {
    if (!rows.has(e.uci))
      rows.set(e.uci, {
        uci: e.uci,
        san: e.san,
        to: e.to,
        book: false,
        main: false,
        transposition: true,
        ...extra(e.uci),
      });
  }
  for (const m of mine?.values() ?? []) {
    if (!rows.has(m.uci))
      rows.set(m.uci, {
        uci: m.uci,
        san: m.san,
        to: m.to,
        book: false,
        main: false,
        transposition: false,
        ...extra(m.uci),
      });
  }
  if (explorer?.total) {
    const pos = positionFromKey(key);
    let gaps = 0;
    for (const m of explorer.moves) {
      if (rows.has(m.uci) || m.total / explorer.total < GAP_SHARE || gaps >= GAP_COUNT) continue;
      const move = moveFromUci(pos, m.uci);
      if (!move) continue;
      const to = playLegal(pos, move).played.to;
      rows.set(m.uci, { uci: m.uci, san: m.san, to, book: false, main: false, transposition: false, ...extra(m.uci) });
      gaps++;
    }
  }
  const pop = (r: CourseTreeRow) => r.share ?? 0;
  const rank = (r: CourseTreeRow) => (r.book ? 0 : r.transposition ? 1 : 2);
  return [...rows.values()].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      Number(b.main) - Number(a.main) ||
      (b.mine?.games ?? 0) - (a.mine?.games ?? 0) ||
      pop(b) - pop(a) ||
      a.san.localeCompare(b.san),
  );
}

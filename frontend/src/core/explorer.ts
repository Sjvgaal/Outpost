/**
 * Opening-explorer data and row ordering (SPEC §3.2). Pure: the client in
 * src/explorer fetches; this module normalises and sorts.
 */
import { parseSan } from 'chessops/san';
import { positionFromKey, type PositionKey } from './fen-key';
import { edgesFrom, reachableKeys, transpositionMoves } from './course';
import { playLegal } from './moves';
import type { Course, Edge, ExplorerDb } from './types';

export interface Wdl {
  white: number;
  draws: number;
  black: number;
}

export interface ExplorerMove extends Wdl {
  /** Standard UCI (castling as e1g1). */
  uci: string;
  san: string;
  total: number;
  averageRating?: number;
}

export interface ExplorerData extends Wdl {
  db: ExplorerDb;
  total: number;
  moves: ExplorerMove[];
  opening?: { eco: string; name: string };
}

/** A popular explorer move, or one met in your games, that is not in the repertoire. Never saved. */
export interface GapEdge extends Edge {
  gap: true;
  /** How often you met this move in your own games. */
  met?: number;
}

export function isGap(edge: Edge): edge is GapEdge {
  return (edge as Partial<GapEdge>).gap === true;
}

interface RawMove {
  uci?: string;
  san?: string;
  white?: number;
  draws?: number;
  black?: number;
  averageRating?: number;
}

/** Normalise a Lichess explorer response. Moves are matched by SAN, so castling notation never matters. */
export function normalizeExplorer(key: PositionKey, db: ExplorerDb, raw: unknown): ExplorerData {
  const r = (raw ?? {}) as {
    white?: number;
    draws?: number;
    black?: number;
    moves?: RawMove[];
    opening?: { eco: string; name: string } | null;
  };
  const pos = positionFromKey(key);
  const moves: ExplorerMove[] = [];
  for (const m of r.moves ?? []) {
    const move = m.san ? parseSan(pos, m.san) : undefined;
    if (!move) continue;
    const { played } = playLegal(pos, move);
    const white = m.white ?? 0;
    const draws = m.draws ?? 0;
    const black = m.black ?? 0;
    const em: ExplorerMove = { uci: played.uci, san: played.san, white, draws, black, total: white + draws + black };
    if (m.averageRating) em.averageRating = m.averageRating;
    moves.push(em);
  }
  const white = r.white ?? 0;
  const draws = r.draws ?? 0;
  const black = r.black ?? 0;
  const data: ExplorerData = { db, white, draws, black, total: white + draws + black, moves };
  if (r.opening) data.opening = r.opening;
  return data;
}

export interface RowOptions {
  /** How many non-book explorer moves to show (0 = none). */
  gapCount: number;
  /** Minimum share of games for a gap row, 0–1. */
  minShare: number;
}

export const DEFAULT_ROW_OPTIONS: RowOptions = { gapCount: 5, minShare: 0.02 };

export interface Rows {
  /** Book moves and transpositions, most popular first (book order as fallback). */
  rows: Edge[];
  /** Popular moves that are not in the repertoire, shown dimmed. */
  gaps: GapEdge[];
  /** Explorer stats per UCI. */
  stats: Map<string, ExplorerMove>;
}

export function buildRows(
  course: Course,
  anchorKey: PositionKey,
  explorer?: ExplorerData,
  opts: RowOptions = DEFAULT_ROW_OPTIONS,
  book = reachableKeys(course),
  /** Moves played from the anchor in your own games (uci → count). Unprepared ones become gap rows first. */
  mine?: ReadonlyMap<string, { san: string; games: number }>,
): Rows {
  const stats = new Map((explorer?.moves ?? []).map((m) => [m.uci, m]));
  const games = (e: Edge) => stats.get(e.uci)?.total ?? -1;
  const book_ = edgesFrom(course, anchorKey);
  const tps = transpositionMoves(course, anchorKey, book);
  // Book moves keep priority over transpositions only when neither has explorer data.
  const rows = [...book_, ...tps]
    .map((e, i) => ({ e, i }))
    .sort((a, b) => games(b.e) - games(a.e) || a.i - b.i)
    .map(({ e }) => e);

  const known = new Set(rows.map((e) => e.uci));
  const gaps: GapEdge[] = [];
  const pos = positionFromKey(anchorKey);
  // Moves you actually met but have not prepared, most frequent first.
  for (const [uci, m] of [...(mine ?? [])].sort((a, b) => b[1].games - a[1].games).slice(0, 8)) {
    if (known.has(uci)) continue;
    const move = parseSan(pos, m.san);
    if (!move) continue;
    const { played } = playLegal(pos, move);
    gaps.push({ ...played, note: '', tags: [], main: false, order: 2_000_000 + gaps.length, gap: true, met: m.games });
    known.add(uci);
  }
  const mineGaps = gaps.length;
  if (explorer && opts.gapCount > 0 && explorer.total > 0) {
    for (const m of explorer.moves) {
      if (gaps.length - mineGaps >= opts.gapCount) break;
      if (known.has(m.uci) || m.total / explorer.total < opts.minShare) continue;
      const move = parseSan(pos, m.san);
      if (!move) continue;
      const { played } = playLegal(pos, move);
      gaps.push({ ...played, note: '', tags: [], main: false, order: 2_000_000 + gaps.length, gap: true });
    }
  }
  return { rows, gaps, stats };
}

/** Course data model (SPEC §4.2). */
import type { PositionKey } from './fen-key';

export type Side = 'white' | 'black';

export const DEFAULT_TAGS = ['main line', 'critical', 'sideline', 'trap', 'review'] as const;

export interface PositionData {
  /** Markdown. */
  note: string;
  tags: string[];
  updatedAt: string;
}

export interface Edge {
  /** Standard UCI (castling as e1g1). */
  uci: string;
  san: string;
  to: PositionKey;
  /** Markdown: why this move is played or how to meet it. */
  note: string;
  tags: string[];
  /** Only one main move per position. */
  main: boolean;
  /** Book order (fallback sort when there is no explorer data). */
  order: number;
}

/**
 * A legal move from a book position into another book position that is not
 * stored as an edge: a transposition. Computed on the fly, never saved.
 */
export interface TranspositionEdge extends Edge {
  transposition: true;
}

export function isTransposition(edge: Edge): edge is TranspositionEdge {
  return (edge as Partial<TranspositionEdge>).transposition === true;
}

export interface Analysis {
  id: string;
  fromKey: PositionKey;
  title: string;
  /** PGN of the analysis tree starting at fromKey, with a [FEN] header. */
  pgn: string;
  createdAt: string;
  updatedAt: string;
}

export type ExplorerDb = 'lichess' | 'masters';

export interface CourseSettings {
  explorerDb: ExplorerDb;
  ratings: number[];
  speeds: string[];
}

export type Cover = null | { type: 'image'; dataUrl: string };

export interface Course {
  format: 'chessrep';
  version: 1;
  id: string;
  title: string;
  /** The repertoire side. */
  side: Side;
  /** SAN moves from the start position (or from rootFen) to the course root. */
  rootMoves: string[];
  /** Custom start position (full FEN); omitted for the standard start. */
  rootFen?: string;
  cover: Cover;
  settings: CourseSettings;
  positions: Record<PositionKey, PositionData>;
  edges: Record<PositionKey, Edge[]>;
  analyses: Analysis[];
  createdAt: string;
  updatedAt: string;
}

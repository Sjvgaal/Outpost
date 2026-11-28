/** Pure helpers for Play vs computer (SPEC §3.3). */
import type { Position } from 'chessops/chess';
import type { ExplorerData } from './explorer';
import type { PositionKey } from './fen-key';

export type OpponentStyle = 'human' | 'engine';

/**
 * A "human" opponent move: sampled from the explorer, weighted by popularity,
 * while the position has at least `minGames` games. `rand` is in [0, 1).
 */
export function sampleExplorerMove(data: ExplorerData | undefined, minGames: number, rand: number): string | undefined {
  if (!data || data.total < minGames) return undefined;
  const moves = data.moves.filter((m) => m.total > 0);
  const total = moves.reduce((s, m) => s + m.total, 0);
  if (!total) return undefined;
  let r = rand * total;
  for (const m of moves) {
    r -= m.total;
    if (r < 0) return m.uci;
  }
  return moves[moves.length - 1]!.uci;
}

export type GameEnd =
  | { result: '1-0' | '0-1'; reason: 'checkmate' | 'resignation' }
  | {
      result: '1/2-1/2';
      reason: 'stalemate' | 'insufficient material' | 'threefold repetition' | 'fifty-move rule' | 'agreement';
    };

/** Game end after a move, given how often each position key has occurred (including the current one). */
export function gameEnd(pos: Position, seen: ReadonlyMap<PositionKey, number>, key: PositionKey): GameEnd | undefined {
  if (pos.isCheckmate()) return { result: pos.turn === 'white' ? '0-1' : '1-0', reason: 'checkmate' };
  if (pos.isStalemate()) return { result: '1/2-1/2', reason: 'stalemate' };
  if (pos.isInsufficientMaterial()) return { result: '1/2-1/2', reason: 'insufficient material' };
  if ((seen.get(key) ?? 0) >= 3) return { result: '1/2-1/2', reason: 'threefold repetition' };
  if (pos.halfmoves >= 100) return { result: '1/2-1/2', reason: 'fifty-move rule' };
  return undefined;
}

export interface Mistake {
  /** Index into the game's moves (0 = first move played in the game). */
  index: number;
  /** Eval before and after, in centipawns from the player's point of view (mates clamped). */
  before: number;
  after: number;
}

/**
 * Simple blunder check: moves by `player` after which the evaluation dropped
 * by at least `threshold` centipawns. `evals[i]` is the White-POV eval of the
 * position before move i; `evals[moves]` after the last move.
 */
export function findMistakes(
  evals: readonly number[],
  firstMover: 'white' | 'black',
  player: 'white' | 'black',
  threshold = 150,
): Mistake[] {
  const clamp = (v: number) => Math.max(-1000, Math.min(1000, v));
  const out: Mistake[] = [];
  for (let i = 0; i + 1 < evals.length; i++) {
    const mover = (i % 2 === 0) === (firstMover === 'white') ? 'white' : 'black';
    if (mover !== player) continue;
    const sign = player === 'white' ? 1 : -1;
    const before = clamp(evals[i]!) * sign;
    const after = clamp(evals[i + 1]!) * sign;
    if (before - after >= threshold) out.push({ index: i, before, after });
  }
  return out;
}

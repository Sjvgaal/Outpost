/** Turn chessops positions into chessground props, and chessground moves back into UCI. */
import type { Position } from 'chessops/chess';
import { chessgroundDests } from 'chessops/compat';
import { parseSquare } from 'chessops/util';
import type { Key } from 'chessground/types';
import type { DrawShape } from 'chessground/draw';
import { keyToFen, positionFromKey, type PositionKey } from '../core/fen-key';
import { moveFromUci, uciOf } from '../core/moves';

export interface BoardState {
  fen: string;
  turnColor: 'white' | 'black';
  dests: Map<Key, Key[]>;
  check: boolean;
}

export function boardState(key: PositionKey, pos: Position = positionFromKey(key)): BoardState {
  return {
    fen: keyToFen(key),
    turnColor: pos.turn,
    dests: chessgroundDests(pos) as Map<Key, Key[]>,
    check: pos.isCheck(),
  };
}

export function uciSquares(uci: string | undefined): [Key, Key] | undefined {
  return uci ? [uci.slice(0, 2) as Key, uci.slice(2, 4) as Key] : undefined;
}

export function arrow(uci: string, brush = 'green'): DrawShape {
  return { orig: uci.slice(0, 2) as Key, dest: uci.slice(2, 4) as Key, brush };
}

/** UCI (standard castling) for a chessground move; pawns reaching the last rank promote to a queen. */
export function uciFromBoard(pos: Position, orig: Key, dest: Key): string | undefined {
  const from = parseSquare(orig);
  const piece = from === undefined ? undefined : pos.board.get(from);
  const promo = piece?.role === 'pawn' && (dest[1] === '8' || dest[1] === '1') ? 'q' : '';
  const move = moveFromUci(pos, orig + dest + promo);
  return move ? uciOf(pos, move) : undefined;
}

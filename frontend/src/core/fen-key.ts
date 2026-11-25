/**
 * Normalised position keys (SPEC §4.1).
 *
 * key(position) = the first four FEN fields: placement, side to move,
 * castling rights and en passant square, where
 *  - the en passant square is kept only if a legal en passant capture exists,
 *  - castling rights are only those still valid (king and rook on their squares).
 *
 * Halfmove and fullmove counters are dropped, so transpositions share a key.
 */
import { Chess, type Position } from 'chessops/chess';
import { makeFen, parseFen } from 'chessops/fen';

export type PositionKey = string;

/** Key of a chessops position. `toSetup()` already keeps only a legal ep square. */
export function positionKey(pos: Position): PositionKey {
  return makeFen(pos.toSetup()).split(' ').slice(0, 4).join(' ');
}

/** Parse a full FEN (or a 4-field key) into a legal standard-chess position. Throws on invalid input. */
export function positionFromFen(fen: string): Chess {
  const fields = fen.trim().split(/\s+/);
  const full = fields.length >= 6 ? fields.join(' ') : [...fields.slice(0, 4), '0', '1'].join(' ');
  const setup = parseFen(full).unwrap();
  return Chess.fromSetup(setup).unwrap();
}

/** Normalise any FEN string to a position key. Throws on invalid or illegal positions. */
export function fenToKey(fen: string): PositionKey {
  return positionKey(positionFromFen(fen));
}

/** A position for a key (move counters reset to `0 1`). */
export function positionFromKey(key: PositionKey): Chess {
  return positionFromFen(key);
}

/** A full 6-field FEN for a key, e.g. for chessground or external sites. */
export function keyToFen(key: PositionKey, halfmoves = 0, fullmoves = 1): string {
  return `${key} ${halfmoves} ${fullmoves}`;
}

/** Side to move encoded in a key. */
export function turnOfKey(key: PositionKey): 'white' | 'black' {
  return key.split(' ')[1] === 'b' ? 'black' : 'white';
}

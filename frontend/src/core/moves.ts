/** Small helpers around chessops moves: UCI and SAN conversion and playing lines. */
import { Chess, type Position } from 'chessops/chess';
import { makeSan, parseSan } from 'chessops/san';
import { makeUci, parseUci } from 'chessops/util';
import type { Move } from 'chessops/types';
import { positionKey, type PositionKey } from './fen-key';

export type { Move };

export function startPosition(): Chess {
  return Chess.default();
}

/**
 * UCI in standard notation. chessops encodes castling as king → own rook square
 * (e1h1); course files, the explorer and engines use king → destination (e1g1).
 */
export function uciOf(pos: Position, move: Move): string {
  if ('from' in move) {
    const piece = pos.board.get(move.from);
    const target = pos.board.get(move.to);
    if (piece?.role === 'king' && target?.role === 'rook' && target.color === piece.color) {
      const to = move.to > move.from ? move.from + 2 : move.from - 2;
      return makeUci({ from: move.from, to });
    }
  }
  return makeUci(move);
}

/** Parse a UCI move (standard e1g1 or chessops e1h1 castling) and check it is legal in `pos`. */
export function moveFromUci(pos: Position, uci: string): Move | undefined {
  const move = parseUci(uci);
  if (!move) return undefined;
  if (pos.isLegal(move)) return move;
  if ('from' in move) {
    const piece = pos.board.get(move.from);
    if (piece?.role === 'king' && Math.abs(move.to - move.from) === 2) {
      const rookSq = move.to > move.from ? move.from + 3 : move.from - 4;
      const castle = { from: move.from, to: rookSq };
      if (pos.isLegal(castle)) return castle;
    }
  }
  return undefined;
}

export interface PlayedMove {
  /** Standard UCI (castling as e1g1). */
  uci: string;
  san: string;
  /** Key of the position after the move. */
  to: PositionKey;
}

/** Play a legal move on a clone of `pos`. */
export function playLegal(pos: Position, move: Move): { pos: Position; played: PlayedMove } {
  const next = pos.clone();
  const uci = uciOf(next, move);
  const san = makeSan(next, move);
  next.play(move);
  return { pos: next, played: { uci, san, to: positionKey(next) } };
}

/** Play a move given as SAN or UCI on a clone of `pos`. Returns undefined if illegal. */
export function playMove(pos: Position, moveText: string): { pos: Position; played: PlayedMove } | undefined {
  const move = parseSan(pos, moveText) ?? moveFromUci(pos, moveText);
  if (!move || !pos.isLegal(move)) return undefined;
  return playLegal(pos, move);
}

/**
 * Parse a line such as "1.d4 Nf6 2.c4 e6" or "d4 Nf6 c4". Move numbers, results,
 * comments and annotation glyphs are ignored. Throws naming the token if a move is illegal.
 */
export function parseSanLine(pos: Position, line: string): { pos: Position; moves: PlayedMove[] } {
  const tokens = line
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/(\d+)\.(\.\.)?/g, ' ')
    .split(/\s+/)
    .map((t) => t.replace(/[!?]+$/, ''))
    .filter((t) => t && !/^(1-0|0-1|1\/2-1\/2|\*|\$\d+)$/.test(t));
  let cur = pos;
  const moves: PlayedMove[] = [];
  for (const token of tokens) {
    const r = playMove(cur, token);
    if (!r) throw new Error(`Illegal or unreadable move: ${token}`);
    cur = r.pos;
    moves.push(r.played);
  }
  return { pos: cur, moves };
}

/** Format SAN moves with move numbers, e.g. "1. d4 Nf6 2. c4" or "3... c5 4. d5". */
export function formatSanLine(sans: readonly string[], startPly = 0): string {
  const out: string[] = [];
  sans.forEach((san, i) => {
    const ply = startPly + i;
    const n = Math.floor(ply / 2) + 1;
    if (ply % 2 === 0) out.push(`${n}. ${san}`);
    else out.push(i === 0 ? `${n}... ${san}` : san);
  });
  return out.join(' ');
}

/** Ply number (0 = white's first move) of a position, from its full FEN counters. */
export function plyOf(pos: Position): number {
  return (pos.fullmoves - 1) * 2 + (pos.turn === 'white' ? 0 : 1);
}

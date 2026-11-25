import { describe, expect, it } from 'vitest';
import { fenToKey, keyToFen, positionFromKey, positionKey } from '../../src/core/fen-key';
import { parseSanLine, startPosition } from '../../src/core/moves';

const keyAfter = (line: string) => positionKey(parseSanLine(startPosition(), line).pos);
const START_KEY = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -';

describe('position key (SPEC §4.1)', () => {
  it('is the first four FEN fields', () => {
    expect(positionKey(startPosition())).toBe(START_KEY);
  });

  it('1.d4 Nf6 2.c4 e6 and 1.c4 e6 2.d4 Nf6 give the same key', () => {
    expect(keyAfter('1.d4 Nf6 2.c4 e6')).toBe(keyAfter('1.c4 e6 2.d4 Nf6'));
  });

  it('1.Nf3 Nf6 2.Ng1 Ng8 gives the start key, castling rights intact', () => {
    expect(keyAfter('1.Nf3 Nf6 2.Ng1 Ng8')).toBe(START_KEY);
  });

  it('1.e4 gives en passant "-"', () => {
    expect(keyAfter('1.e4')).toBe('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -');
  });

  it('drops a raw FEN en passant square when no capture is possible', () => {
    expect(fenToKey('rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq d3 0 1')).toBe(
      'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq -',
    );
  });

  it('keeps the en passant square when a legal capture exists', () => {
    const key = keyAfter('1.e4 a6 2.e5 d5');
    expect(key.split(' ')[3]).toBe('d6');
    expect(key).toBe('rnbqkbnr/1pp1pppp/p7/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6');
  });

  it('drops the en passant square when the only capture is illegal (pinned)', () => {
    // exd6 e.p. would clear rank 5 and expose the king on a5 to the rook on h5.
    expect(fenToKey('8/8/8/K2pP2r/8/8/8/7k w - d6 0 2')).toBe('8/8/8/K2pP2r/8/8/8/7k w - -');
  });

  it('keeps only castling rights that are still valid', () => {
    expect(fenToKey('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBN1 w KQkq - 0 1').split(' ')[2]).toBe('Qkq');
  });

  it('loses castling rights for good once the king has moved', () => {
    expect(keyAfter('1.e4 e5 2.Ke2 Ke7 3.Ke1 Ke8').split(' ')[2]).toBe('-');
  });

  it('ignores halfmove and fullmove counters', () => {
    expect(fenToKey(`${START_KEY} 12 40`)).toBe(START_KEY);
  });

  it('round-trips through keyToFen / positionFromKey', () => {
    const key = keyAfter('1.d4 Nf6 2.c4 e6 3.Nc3 Bb4');
    expect(positionKey(positionFromKey(key))).toBe(key);
    expect(keyToFen(key)).toBe(`${key} 0 1`);
  });

  it('rejects invalid FEN', () => {
    expect(() => fenToKey('not a fen')).toThrow();
  });
});

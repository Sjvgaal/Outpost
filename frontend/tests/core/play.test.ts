import { describe, expect, it } from 'vitest';
import { findMistakes, gameEnd, sampleExplorerMove } from '../../src/core/play';
import type { ExplorerData } from '../../src/core/explorer';
import { parseSanLine, startPosition } from '../../src/core/moves';
import { positionFromFen, positionKey } from '../../src/core/fen-key';

const data = (moves: [string, number][]): ExplorerData => ({
  db: 'lichess',
  white: 0,
  draws: 0,
  black: 0,
  total: moves.reduce((s, [, n]) => s + n, 0),
  moves: moves.map(([uci, n]) => ({ uci, san: uci, white: n, draws: 0, black: 0, total: n })),
});

describe('play helpers', () => {
  it('samples explorer moves by popularity', () => {
    const d = data([
      ['e2e4', 60],
      ['d2d4', 30],
      ['c2c4', 10],
    ]);
    expect(sampleExplorerMove(d, 20, 0)).toBe('e2e4');
    expect(sampleExplorerMove(d, 20, 0.59)).toBe('e2e4');
    expect(sampleExplorerMove(d, 20, 0.6)).toBe('d2d4');
    expect(sampleExplorerMove(d, 20, 0.95)).toBe('c2c4');
    expect(sampleExplorerMove(d, 101, 0.5)).toBeUndefined();
    expect(sampleExplorerMove(undefined, 0, 0.5)).toBeUndefined();
  });

  it('detects mate, stalemate and repetition', () => {
    const mate = parseSanLine(startPosition(), 'f3 e5 g4 Qh4#').pos;
    expect(gameEnd(mate, new Map(), positionKey(mate))).toEqual({ result: '0-1', reason: 'checkmate' });
    const stale = positionFromFen('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1');
    expect(gameEnd(stale, new Map(), positionKey(stale))?.reason).toBe('stalemate');
    const p = startPosition();
    const k = positionKey(p);
    expect(gameEnd(p, new Map([[k, 3]]), k)?.reason).toBe('threefold repetition');
    expect(gameEnd(p, new Map([[k, 2]]), k)).toBeUndefined();
  });

  it('finds the player’s big eval drops only', () => {
    // White moves at 0, 2; Black at 1, 3.
    const evals = [30, 20, 300, -50, -60];
    expect(findMistakes(evals, 'white', 'white').map((m) => m.index)).toEqual([2]);
    // Black's move at 1 lets the eval go from +0.20 to +3.00.
    expect(findMistakes(evals, 'white', 'black').map((m) => m.index)).toEqual([1]);
    // When Black moves first, Black moves at 0 and 2.
    expect(findMistakes([0, 0, 0, 500], 'black', 'black').map((m) => m.index)).toEqual([2]);
    expect(findMistakes([0, 0, 0, -500], 'black', 'black').map((m) => m.index)).toEqual([]);
  });
});

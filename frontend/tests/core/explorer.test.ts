import { describe, expect, it } from 'vitest';
import { createCourse, rootKey } from '../../src/core/course';
import { buildRows, isGap, normalizeExplorer } from '../../src/core/explorer';
import { addSan } from './helpers';

const raw = (moves: [string, string, number][]) => ({
  white: 0,
  draws: 0,
  black: 0,
  moves: moves.map(([uci, san, n]) => ({ uci, san, white: n, draws: 0, black: 0 })),
});

describe('explorer rows', () => {
  const course = () => {
    const c = createCourse({ title: 'x', side: 'white', rootLine: '1.d4' });
    addSan(c, 'd5 Nf3');
    addSan(c, 'Nf6 Nf3');
    addSan(c, 'f5 Nf3');
    return c;
  };

  it('sorts book moves by popularity, book order as fallback', () => {
    const c = course();
    const data = normalizeExplorer(
      rootKey(c),
      'lichess',
      raw([
        ['g8f6', 'Nf6', 500],
        ['d7d5', 'd5', 300],
        ['e7e6', 'e6', 100],
        ['c7c5', 'c5', 15],
        ['g7g6', 'g6', 10],
        ['b7b5', 'b5', 1],
      ]),
    );
    data.total = 926;
    const r = buildRows(c, rootKey(c), data);
    expect(r.rows.map((e) => e.san)).toEqual(['Nf6', 'd5', 'f5']);
    // Gaps: popular non-book moves above 2% share.
    expect(r.gaps.map((e) => e.san)).toEqual(['e6']);
    expect(r.gaps.every(isGap)).toBe(true);
    expect(r.stats.get('g8f6')?.total).toBe(500);
  });

  it('keeps book order without explorer data and shows no gaps', () => {
    const c = course();
    const r = buildRows(c, rootKey(c));
    expect(r.rows.map((e) => e.san)).toEqual(['d5', 'Nf6', 'f5']);
    expect(r.gaps).toEqual([]);
  });

  it('normalises castling to standard UCI by SAN', () => {
    const c = createCourse({ title: 'x', side: 'white', rootLine: 'e4 e5 Nf3 Nc6 Bc4 Bc5' });
    const data = normalizeExplorer(rootKey(c), 'masters', raw([['e1h1', 'O-O', 50]]));
    expect(data.moves[0]).toMatchObject({ uci: 'e1g1', san: 'O-O', total: 50 });
  });

  it('includes transpositions among the sorted rows', () => {
    const c = course();
    addSan(c, 'Nf6 c4 e6');
    addSan(c, 'e6 c4');
    // After 1...e6 2.c4, Nf6 transposes into 1...Nf6 2.c4 e6.
    const after = c.edges[rootKey(c)]!.find((e) => e.san === 'e6')!.to;
    const afterC4 = c.edges[after]!.find((e) => e.san === 'c4')!.to;
    const data = normalizeExplorer(
      afterC4,
      'lichess',
      raw([
        ['g8f6', 'Nf6', 900],
        ['f8b4', 'Bb4+', 100],
      ]),
    );
    data.total = 1000;
    const r = buildRows(c, afterC4, data);
    expect(r.rows.map((e) => e.san)).toEqual(['Nf6']);
    expect(r.gaps.map((e) => e.san)).toEqual(['Bb4+']);
  });
});

describe('gap rows from your own games', () => {
  it('lists unprepared moves you met first, then popular explorer moves', () => {
    const c = createCourse({ title: 'x', side: 'white', rootLine: '1.d4' });
    addSan(c, 'd5 Nf3');
    const data = normalizeExplorer(
      rootKey(c),
      'lichess',
      raw([
        ['g8f6', 'Nf6', 500],
        ['d7d5', 'd5', 300],
        ['e7e6', 'e6', 100],
      ]),
    );
    data.total = 900;
    const mine = new Map([
      ['f7f5', { san: 'f5', games: 3 }],
      ['g8f6', { san: 'Nf6', games: 7 }],
      ['d7d5', { san: 'd5', games: 10 }], // in the book: not a gap
    ]);
    const r = buildRows(c, rootKey(c), data, { gapCount: 5, minShare: 0.02 }, undefined, mine);
    expect(r.gaps.map((g) => [g.san, g.met])).toEqual([
      ['Nf6', 7],
      ['f5', 3],
      ['e6', undefined],
    ]);
  });
});

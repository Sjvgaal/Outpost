import { describe, expect, it } from 'vitest';
import { addToTree, courseTreeRows, newTree, treeMoves } from '../../src/core/tree';
import { createCourse, reachableKeys, rootKey, setMainMove } from '../../src/core/course';
import { positionKey } from '../../src/core/fen-key';
import { startPosition } from '../../src/core/moves';
import type { GameRecord } from '../../src/core/games';
import type { ExplorerData } from '../../src/core/explorer';
import { addSan, keyAfterSan } from './helpers';

let n = 0;
const game = (
  moves: string,
  myColor: 'white' | 'black',
  result: GameRecord['result'],
  playedAt = '2026-01-01',
): GameRecord => ({
  id: `g${n++}`,
  site: 'lichess',
  accountId: 'a',
  url: '',
  playedAt,
  speed: 'blitz',
  rated: true,
  white: { name: 'w' },
  black: { name: 'b' },
  myColor,
  result,
  moves,
});
const START = positionKey(startPosition());

describe('opening tree from games', () => {
  it('counts moves per position with results from the player side, transpositions together', () => {
    const tree = newTree();
    addToTree(tree, [
      game('d4 Nf6 c4 e6', 'white', '1-0', '2026-01-01'),
      game('d4 Nf6 c4 g6', 'white', '0-1', '2026-02-01'),
      game('c4 Nf6 d4 e6', 'white', '1/2-1/2', '2026-03-01'),
      game('e4 c5', 'black', '0-1'),
    ]);
    expect(tree.get(START)).toMatchObject({ games: 4, win: 2, draw: 1, loss: 1 });
    expect(treeMoves(tree, START).map((m) => [m.san, m.games])).toEqual([
      ['d4', 2],
      ['c4', 1],
      ['e4', 1],
    ]);
    const d4 = treeMoves(tree, START)[0]!;
    expect(d4).toMatchObject({ uci: 'd2d4', win: 1, loss: 1, last: '2026-02-01' });
    // 1.d4 Nf6 2.c4 and 1.c4 Nf6 2.d4 reach the same position: both games count there.
    const after = keyAfterSan(START, 'd4 Nf6 c4');
    expect(after).toBe(keyAfterSan(START, 'c4 Nf6 d4'));
    expect(tree.get(after)?.games).toBe(3);
    expect(treeMoves(tree, after).map((m) => [m.san, m.games])).toEqual([
      ['e6', 2],
      ['g6', 1],
    ]);
  });

  it('stops at the depth limit and at unreadable moves', () => {
    const tree = newTree();
    addToTree(tree, [game('e4 e5 Nf3 Nc6', 'white', '1-0'), game('e4 Zz9 Nf3', 'white', '1-0')], 2);
    expect(tree.get(keyAfterSan(START, 'e4 e5'))?.games).toBe(1);
    expect(tree.get(keyAfterSan(START, 'e4 e5'))?.moves.size).toBe(0);
    expect(tree.get(keyAfterSan(START, 'e4'))?.games).toBe(2);
  });
});

describe('course tree rows', () => {
  it('lists course moves first, then your moves and popular moves the course lacks', () => {
    const course = createCourse({ title: 'd4', side: 'white', rootLine: '1.d4' });
    addSan(course, 'Nf6 c4 e6');
    addSan(course, 'd5 c4');
    setMainMove(course, rootKey(course), course.edges[rootKey(course)]!.find((e) => e.san === 'd5')!.uci);
    const tree = newTree();
    addToTree(tree, [game('d4 Nf6 c4', 'white', '1-0'), game('d4 f5 g3', 'white', '0-1')]);
    const explorer: ExplorerData = {
      db: 'lichess',
      white: 50,
      draws: 10,
      black: 40,
      total: 100,
      moves: [
        { uci: 'g8f6', san: 'Nf6', total: 50, white: 25, draws: 5, black: 20 },
        { uci: 'd7d5', san: 'd5', total: 30, white: 15, draws: 3, black: 12 },
        { uci: 'e7e6', san: 'e6', total: 15, white: 7, draws: 2, black: 6 },
        { uci: 'a7a6', san: 'a6', total: 2, white: 1, draws: 0, black: 1 },
      ],
    };
    const rows = courseTreeRows(course, rootKey(course), reachableKeys(course), tree, explorer);
    expect(rows.map((r) => r.san)).toEqual(['d5', 'Nf6', 'f5', 'e6']);
    expect(rows[0]).toMatchObject({ book: true, main: true, share: 0.3 });
    expect(rows[1]).toMatchObject({ book: true, mine: { games: 1, win: 1 } });
    expect(rows[2]).toMatchObject({ book: false, mine: { games: 1, loss: 1 } });
    // e6 (15%) is popular enough to show; a6 (2%) is not.
    expect(rows[3]).toMatchObject({ book: false, share: 0.15 });
  });
});

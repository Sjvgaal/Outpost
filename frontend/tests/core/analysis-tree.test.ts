import { describe, expect, it } from 'vitest';
import {
  addLine,
  addMove,
  createTree,
  deleteNode,
  fromPgn,
  mainlineEnd,
  pathOf,
  promote,
  toPgn,
} from '../../src/core/analysis-tree';
import { INITIAL_FEN } from 'chessops/fen';

const AFTER_D4_D5 = 'rnbqkbnr/ppp1pppp/8/3p4/3P4/8/PPP1PPPP/RNBQKBNR w KQkq - 0 2';

describe('analysis tree', () => {
  it('adds moves and variations, reusing existing children', () => {
    const t = createTree(INITIAL_FEN);
    const e4 = addMove(t, t.root, 'e2e4')!;
    const again = addMove(t, t.root, 'e2e4');
    expect(again).toBe(e4);
    addMove(t, t.root, 'd2d4');
    expect(t.root.children.map((c) => c.san)).toEqual(['e4', 'd4']);
    expect(addMove(t, t.root, 'e2e5')).toBeUndefined();
  });

  it('keeps real move counters in FEN', () => {
    const t = createTree(AFTER_D4_D5);
    const end = addLine(t, t.root, ['c2c4', 'e7e6', 'b1c3']);
    expect(end.fen.split(' ').slice(4)).toEqual(['1', '3']);
    expect(pathOf(end).map((n) => n.san ?? '·')).toEqual(['·', 'c4', 'e6', 'Nc3']);
  });

  it('promotes and deletes variations', () => {
    const t = createTree(INITIAL_FEN);
    addLine(t, t.root, ['e2e4', 'e7e5']);
    const sic = addLine(t, t.root, ['e2e4', 'c7c5']);
    promote(sic);
    expect(t.root.children[0]!.children.map((c) => c.san)).toEqual(['c5', 'e5']);
    expect(deleteNode(sic)?.san).toBe('e4');
    expect(mainlineEnd(t.root).san).toBe('e5');
  });

  it('round-trips through PGN with variations and comments', () => {
    const t = createTree(AFTER_D4_D5);
    const main = addLine(t, t.root, ['c2c4', 'e7e6', 'b1c3', 'g8f6']);
    main.comment = 'QGD main line';
    addLine(t, t.root.children[0]!, ['d5c4', 'e2e4']);
    t.root.comment = 'From the book position';
    const pgn = toPgn(t, { Event: 'Test' });
    expect(pgn).toContain('[FEN "rnbqkbnr/ppp1pppp/8/3p4/3P4/8/PPP1PPPP/RNBQKBNR w KQkq - 0 2"]');
    expect(pgn).toContain('2. c4 e6 ( 2... dxc4 3. e4 ) 3. Nc3 Nf6 { QGD main line }');
    const back = fromPgn(pgn);
    expect(toPgn(back, { Event: 'Test' })).toBe(pgn);
  });
});

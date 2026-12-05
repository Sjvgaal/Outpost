import { describe, expect, it } from 'vitest';
import {
  createCourse,
  edgesFrom,
  getEdge,
  getPosition,
  positionCount,
  rootKey,
  setEdgeNote,
  setEdgeTags,
  setPositionNote,
  setPositionTags,
} from '../../src/core/course';
import { courseFromPgn, exportPgn, importPgnInto } from '../../src/core/pgn';
import { addSan, contentOf, keyAfterSan } from './helpers';

const NESTED = `[Event "Catalan sketch"]
[Result "*"]
[Orientation "white"]

{ Start of the course. }
1. d4 Nf6 { The most flexible reply. } 2. c4 e6 { Heading for the Nimzo or the QGD. }
( 2... g6 { King's Indian setup. } 3. Nc3 Bg7 ( 3... d5 { Grünfeld. } 4. cxd5 Nxd5 ) 4. e4 )
( 2... c5 $5 { Benoni: critical. } 3. d5 )
3. g3 d5 ( 3... Bb4+ 4. Bd2 ) 4. Bg2 *`;

describe('PGN import', () => {
  it('merges all variations and comments into the graph', () => {
    const { course, result } = courseFromPgn(NESTED);
    expect(result).toMatchObject({ games: 1, skippedGames: 0, warnings: [] });
    expect(course.title).toBe('Catalan sketch');
    expect(course.side).toBe('white');
    const root = rootKey(course);
    expect(getPosition(course, root)?.note).toBe('Start of the course.');
    const afterE6 = keyAfterSan(root, 'd4 Nf6 c4 e6');
    expect(getPosition(course, afterE6)?.note).toBe('Heading for the Nimzo or the QGD.');
    expect(edgesFrom(course, afterE6).map((e) => e.san)).toEqual(['g3']);
    const afterC4 = keyAfterSan(root, 'd4 Nf6 c4');
    expect(edgesFrom(course, afterC4).map((e) => e.san)).toEqual(['e6', 'g6', 'c5']);
    expect(getPosition(course, keyAfterSan(root, 'd4 Nf6 c4 c5'))).toMatchObject({
      note: 'Benoni: critical.',
      tags: ['critical'],
    });
    expect(getPosition(course, keyAfterSan(root, 'd4 Nf6 c4 g6 Nc3 d5'))?.note).toBe('Grünfeld.');
    expect(result.movesAdded).toBe(positionCount(course) - 1);
  });

  it('only adds moves once the game reaches the book', () => {
    const c = createCourse({ title: 'x', side: 'white', rootLine: '1.d4' });
    const r = importPgnInto(c, '1. d4 d5 2. c4 *\n\n1. e4 e5 *');
    expect(r).toMatchObject({ games: 2, skippedGames: 1, movesAdded: 2 });
    expect(r.warnings[0]).toMatch(/never reaches/);
    expect(edgesFrom(c, rootKey(c)).map((e) => e.san)).toEqual(['d5']);
  });

  it('reports illegal moves and skips that variation', () => {
    const { course, result } = courseFromPgn('1. e4 e5 2. Nf3 ( 2. Ke3 ) Nc6 *');
    expect(result.warnings.join()).toMatch(/illegal move/i);
    expect(positionCount(course)).toBe(5);
  });

  it('strips clock and eval commands from foreign comments', () => {
    const { course } = courseFromPgn('1. e4 { [%clk 0:05:00] [%eval 0.3] Best by test. } *');
    expect(getPosition(course, keyAfterSan(rootKey(course), 'e4'))?.note).toBe('Best by test.');
  });

  it('drops commands it does not know, e.g. the ChessBase evaluation graph', () => {
    const { course } = courseFromPgn(
      '{[%evp 0,15,19,31]} 1. d4 {[%evp 0,1,9,-2] A quiet developing move. [%emt 0:00:05]} Nf6 {[%cal Rb5c7,Rf4c7] Black aims for e5. [%mdl 8192]} *',
    );
    const root = rootKey(course);
    // The start position's comment was only a graph: no note at all.
    expect(course.positions[root]).toBeUndefined();
    expect(getPosition(course, keyAfterSan(root, 'd4'))?.note).toBe('A quiet developing move.');
    expect(getPosition(course, keyAfterSan(root, 'd4 Nf6'))?.note).toBe('Black aims for e5.');
  });

  it('merges into an existing course without duplicating notes', () => {
    const { course } = courseFromPgn(NESTED);
    const before = structuredClone(contentOf(course));
    importPgnInto(course, NESTED);
    expect(contentOf(course)).toEqual(before);
  });

  it('starts from a [FEN] header', () => {
    const pgn = '[FEN "8/8/8/4k3/8/8/4P3/4K3 w - - 0 1"]\n[SetUp "1"]\n\n1. e4 Kd6 *';
    const { course } = courseFromPgn(pgn);
    expect(course.rootFen).toBe('8/8/8/4k3/8/8/4P3/4K3 w - - 0 1');
    expect(positionCount(course)).toBe(3);
  });
});

describe('PGN export', () => {
  it('PGN → graph → PGN round-trips nested variations and comments', () => {
    const { course } = courseFromPgn(NESTED);
    const out = exportPgn(course);
    const { course: again } = courseFromPgn(out);
    expect(contentOf(again)).toEqual(contentOf(course));
    expect(exportPgn(again)).toBe(out);
    // Spot-check the text.
    expect(out).toContain('{ Start of the course. }');
    expect(out).toContain("( 2... g6 { King's Indian setup. }");
    expect(out).toContain('c5 $5 { Benoni: critical. }');
  });

  it('keeps move notes, position notes, tags and multi-line Markdown apart', () => {
    const c = createCourse({ title: 'Notes', side: 'black', rootLine: 'e4' });
    addSan(c, 'c5 Nf3 d6');
    const root = rootKey(c);
    setEdgeNote(c, root, 'c7c5', 'Why the Sicilian.');
    setEdgeTags(c, root, 'c7c5', ['main line', 'review']);
    const k = keyAfterSan(root, 'c5');
    setPositionNote(c, k, '## Plans\n\n- Play ...d6\n- Then ...Nf6');
    setPositionTags(c, k, ['critical', 'trap']);
    const out = exportPgn(c);
    expect(out).toContain('[Orientation "black"]');
    expect(out).toMatch(
      /1\. e4 c5 \$5 \{ \[%move\] \[%tags main line,review\] Why the Sicilian\. \} \{ \[%tags trap\] ## Plans/,
    );
    const { course: back } = courseFromPgn(out);
    expect(back.side).toBe('black');
    const backRoot = rootKey(back);
    const backK = keyAfterSan(backRoot, 'e4 c5');
    const edge = getEdge(back, keyAfterSan(backRoot, 'e4'), 'c7c5');
    expect(edge).toMatchObject({ note: 'Why the Sicilian.', tags: ['main line', 'review'] });
    expect(getPosition(back, backK)).toMatchObject({
      note: '## Plans\n\n- Play ...d6\n- Then ...Nf6',
      tags: ['critical', 'trap'],
    });
  });

  it('starts with the root moves and puts the root note on the last of them', () => {
    const c = createCourse({ title: 'x', side: 'white', rootLine: '1.d4' });
    setPositionNote(c, rootKey(c), 'Queen pawn.');
    addSan(c, 'd5');
    expect(exportPgn(c)).toContain('1. d4 { Queen pawn. } d5 *');
  });

  it('ends transposing branches with "transposes to …"', () => {
    const c = createCourse({ title: 'x', side: 'white', rootLine: '1.d4' });
    addSan(c, 'Nf6 c4 e6 Nc3');
    addSan(c, 'e6 c4 Nf6');
    const out = exportPgn(c);
    expect(out).toContain('{ transposes to 1. d4 Nf6 2. c4 e6 }');
    const { course: back } = courseFromPgn(out);
    // The re-imported course (rooted at the start) contains the same graph below 1.d4.
    expect(positionCount(back)).toBe(positionCount(c) + 1);
    expect(exportPgn(back)).toBe(out);
  });

  it('terminates on cycles', () => {
    const c = createCourse({ title: 'x', side: 'white' });
    addSan(c, 'Nf3 Nf6 Ng1 Ng8');
    expect(exportPgn(c)).toContain('2. Ng1 Ng8 { transposes to the start position }');
  });
});

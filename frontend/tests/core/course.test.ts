import { describe, expect, it } from 'vitest';
import {
  addMove,
  createCourse,
  deleteEdge,
  edgesFrom,
  getPosition,
  mainEdge,
  newId,
  pathTo,
  positionCount,
  reachableKeys,
  reorderEdge,
  rootKey,
  setEdgeNote,
  setMainMove,
  setPositionNote,
  setPositionTags,
  traceLine,
  resolvePath,
  autoAdvanceEdge,
  lichessAnalysisUrl,
  transpositionMoves,
  lineNotes,
  duplicateWithoutNotes,
  edgesFrom as edgesOf,
} from '../../src/core/course';
import { isTransposition, parseSanLine, positionFromKey } from '../../src/core';
import { addSan, keyAfterSan } from './helpers';

const d4Course = () => createCourse({ title: '1.d4 Repertoire', side: 'white', rootLine: '1.d4' });
const ucis = (fromKey: string, line: string) => parseSanLine(positionFromKey(fromKey), line).moves.map((m) => m.uci);

describe('createCourse', () => {
  it('sets the root from a SAN line', () => {
    const c = d4Course();
    expect(c.rootMoves).toEqual(['d4']);
    expect(rootKey(c)).toBe('rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq -');
    expect(positionCount(c)).toBe(1);
  });

  it('accepts an empty root line and a custom FEN', () => {
    expect(createCourse({ title: 'x', side: 'black' }).rootMoves).toEqual([]);
    const c = createCourse({ title: 'x', side: 'white', rootFen: '8/8/8/4k3/8/8/4P3/4K3 w - - 0 1', rootLine: 'e4' });
    expect(rootKey(c)).toBe('8/8/8/4k3/4P3/8/8/4K3 b - -');
  });

  it('rejects an illegal root line', () => {
    expect(() => createCourse({ title: 'x', side: 'white', rootLine: '1.d4 d4' })).toThrow(/d4/);
  });

  it('makes v4 uuids', () => {
    expect(newId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe('course graph', () => {
  it('adds lines as edges and creates positions as needed', () => {
    const c = d4Course();
    addSan(c, 'Nf6 c4 e6 Nc3 Bb4');
    addSan(c, 'd5 c4');
    expect(positionCount(c)).toBe(8);
    const root = rootKey(c);
    expect(edgesFrom(c, root).map((e) => e.san)).toEqual(['Nf6', 'd5']);
    expect(mainEdge(c, root)?.san).toBe('Nf6');
    expect(edgesFrom(c, root).map((e) => e.main)).toEqual([true, false]);
  });

  it('does not duplicate existing edges', () => {
    const c = d4Course();
    addSan(c, 'Nf6 c4');
    const r = addMove(c, rootKey(c), 'g8f6');
    expect(r.created).toBe(false);
    expect(edgesFrom(c, rootKey(c))).toHaveLength(1);
  });

  it('rejects illegal moves', () => {
    const c = d4Course();
    expect(() => addMove(c, rootKey(c), 'e2e4')).toThrow();
  });

  it('stores castling in standard UCI and accepts both forms', () => {
    const c = createCourse({ title: 'x', side: 'white', rootLine: 'e4 e5 Nf3 Nc6 Bc4 Bc5' });
    const r = addMove(c, rootKey(c), 'e1h1');
    expect(r.edge.uci).toBe('e1g1');
    expect(r.edge.san).toBe('O-O');
    expect(addMove(c, rootKey(c), 'e1g1').created).toBe(false);
  });

  it('is a graph: transpositions share one position and its notes', () => {
    const c = createCourse({ title: 'x', side: 'white' });
    addSan(c, 'd4 Nf6 c4 e6');
    addSan(c, 'c4 e6 d4 Nf6');
    const k = keyAfterSan(rootKey(c), 'd4 Nf6 c4 e6');
    expect(keyAfterSan(rootKey(c), 'c4 e6 d4 Nf6')).toBe(k);
    setPositionNote(c, k, 'Nimzo or QGD territory');
    expect(getPosition(c, k)?.note).toBe('Nimzo or QGD territory');
    // Two parents, one child set.
    const parents = Object.values(c.edges)
      .flat()
      .filter((e) => e.to === k);
    expect(parents).toHaveLength(2);
  });

  it('handles cycles back to the root', () => {
    const c = createCourse({ title: 'x', side: 'white' });
    addSan(c, 'Nf3 Nf6 Ng1 Ng8');
    expect(positionCount(c)).toBe(4);
    expect(pathTo(c, rootKey(c))).toEqual([]);
  });

  it('pathTo finds the shortest main-first line', () => {
    const c = d4Course();
    addSan(c, 'Nf6 c4 e6');
    addSan(c, 'e6 c4 Nf6');
    const k = keyAfterSan(rootKey(c), 'Nf6 c4 e6');
    expect(pathTo(c, k)?.map((e) => e.san)).toEqual(['Nf6', 'c4', 'e6']);
    expect(pathTo(c, 'nonsense')).toBeUndefined();
  });

  it('keeps one main move per position', () => {
    const c = d4Course();
    addSan(c, 'Nf6');
    addSan(c, 'd5');
    const root = rootKey(c);
    setMainMove(c, root, 'd7d5');
    expect(
      edgesFrom(c, root)
        .filter((e) => e.main)
        .map((e) => e.san),
    ).toEqual(['d5']);
  });

  it('reorders edges', () => {
    const c = d4Course();
    addSan(c, 'Nf6');
    addSan(c, 'd5');
    addSan(c, 'f5');
    reorderEdge(c, rootKey(c), 'f7f5', 0);
    expect(edgesFrom(c, rootKey(c)).map((e) => e.san)).toEqual(['f5', 'Nf6', 'd5']);
  });

  it('drops empty position entries and dedupes tags', () => {
    const c = d4Course();
    const root = rootKey(c);
    setPositionTags(c, root, ['critical', ' critical ', 'trap', '']);
    expect(getPosition(c, root)?.tags).toEqual(['critical', 'trap']);
    setPositionTags(c, root, []);
    expect(getPosition(c, root)).toBeUndefined();
  });
});

describe('deleteEdge', () => {
  it('removes the subtree and its notes', () => {
    const c = d4Course();
    addSan(c, 'Nf6 c4 e6');
    addSan(c, 'd5 c4 dxc4');
    const root = rootKey(c);
    const qga = keyAfterSan(root, 'd5 c4 dxc4');
    setPositionNote(c, qga, 'QGA');
    setEdgeNote(c, root, 'd7d5', 'Classical');
    const res = deleteEdge(c, root, 'd7d5');
    expect(res.removedKeys).toHaveLength(3);
    expect(res.removedKeys).toContain(qga);
    expect(getPosition(c, qga)).toBeUndefined();
    expect(positionCount(c)).toBe(4);
  });

  it('keeps positions that are still reachable another way', () => {
    const c = d4Course();
    addSan(c, 'Nf6 c4 e6 Nc3');
    addSan(c, 'e6 c4 Nf6 Nc3');
    const root = rootKey(c);
    const shared = keyAfterSan(root, 'Nf6 c4 e6');
    setPositionNote(c, shared, 'keep me');
    deleteEdge(c, root, 'g8f6');
    expect(reachableKeys(c).has(shared)).toBe(true);
    expect(getPosition(c, shared)?.note).toBe('keep me');
    expect(edgesFrom(c, shared).map((e) => e.san)).toEqual(['Nc3']);
  });

  it('promotes another move to main when the main move is deleted', () => {
    const c = d4Course();
    addSan(c, 'Nf6');
    addSan(c, 'd5');
    deleteEdge(c, rootKey(c), 'g8f6');
    expect(mainEdge(c, rootKey(c))).toMatchObject({ san: 'd5', main: true });
  });
});

describe('duplicateWithoutNotes', () => {
  it('keeps the moves, main moves and tags, and drops every note and saved analysis', () => {
    const c = d4Course();
    addSan(c, 'Nf6 c4 e6');
    addSan(c, 'd5 c4');
    const root = rootKey(c);
    const nf6 = keyAfterSan(root, 'Nf6');
    setPositionNote(c, root, 'Queen pawn.');
    setPositionNote(c, nf6, 'Indian defences.');
    setPositionTags(c, nf6, ['critical']);
    setEdgeNote(c, root, edgesOf(c, root)[0]!.uci, 'Most popular.');
    setMainMove(c, root, edgesOf(c, root)[1]!.uci);
    c.analyses.push({ id: 'a', fromKey: nf6, title: 'Mine', pgn: '1. c4 *', createdAt: '', updatedAt: '' });

    const copy = duplicateWithoutNotes(c);
    expect(copy.id).not.toBe(c.id);
    expect(copy.title).toBe('1.d4 Repertoire (moves only)');
    expect(reachableKeys(copy)).toEqual(reachableKeys(c));
    expect(mainEdge(copy, root)?.san).toBe('d5');
    expect(copy.positions[root]).toBeUndefined();
    expect(copy.positions[nf6]).toMatchObject({ note: '', tags: ['critical'] });
    expect(
      Object.values(copy.edges)
        .flat()
        .every((e) => e.note === ''),
    ).toBe(true);
    expect(copy.analyses).toEqual([]);
    // The original is untouched.
    expect(getPosition(c, nf6)?.note).toBe('Indian defences.');
    expect(edgesOf(c, root)[0]!.note).toBe('Most popular.');
  });
});

describe('lineNotes (the story above a position note)', () => {
  it('lists the notes along a line in order, skipping empty notes, repeats and the shown position', () => {
    const c = d4Course();
    addSan(c, 'Nf6 c4 e6 Nc3');
    const root = rootKey(c);
    const k = (line: string) => keyAfterSan(root, line);
    setPositionNote(c, root, 'Queen pawn.');
    setPositionNote(c, k('Nf6'), 'Indian.');
    setPositionNote(c, k('Nf6 c4 e6'), '   ');
    setPositionNote(c, k('Nf6 c4 e6 Nc3'), 'Nimzo.');
    const stops = [
      { key: root, label: '1. d4' },
      { key: k('Nf6'), label: '1... Nf6' },
      { key: k('Nf6 c4'), label: '2. c4' },
      { key: k('Nf6 c4 e6'), label: '2... e6' },
      { key: k('Nf6'), label: 'again' },
      { key: k('Nf6 c4 e6 Nc3'), label: '3. Nc3' },
    ];
    expect(lineNotes(c, stops, k('Nf6 c4 e6 Nc3'))).toEqual([
      { key: root, label: '1. d4', note: 'Queen pawn.' },
      { key: k('Nf6'), label: '1... Nf6', note: 'Indian.' },
    ]);
    expect(lineNotes(c, stops).map((n) => n.label)).toEqual(['1. d4', '1... Nf6', '3. Nc3']);
  });
});

describe('traceLine (notes follow a row board)', () => {
  const setup = () => {
    const c = d4Course();
    addSan(c, 'Nf6 c4 e6 Nc3 Bb4');
    addSan(c, 'e6 c4 Nf6 Nf3');
    return c;
  };

  it('follows stored edges', () => {
    const c = setup();
    const t = traceLine(c, rootKey(c), ucis(rootKey(c), 'Nf6 c4 e6'));
    expect(t).toMatchObject({ inBook: true, transposed: false, bookPlies: 3 });
  });

  it('follows stored edges through a shared position without a transposed flag', () => {
    const c = setup();
    // The graph stores both orders into the same position, so this is all edges.
    const t = traceLine(c, rootKey(c), ucis(rootKey(c), 'e6 c4 Nf6 Nc3'));
    expect(t).toMatchObject({ inBook: true, transposed: false, bookPlies: 4 });
  });

  it('flags a transposition when the position is reached by a different move order', () => {
    const c = d4Course();
    addSan(c, 'Nf6 c4 e6 Nc3 Bb4');
    addSan(c, 'e6 Nf3');
    // 2.c4 after 1...e6 is not stored; 2...Nf6 lands back in the Nf6 c4 e6 position.
    const t = traceLine(c, rootKey(c), ucis(rootKey(c), 'e6 c4 Nf6 Nc3'));
    expect(t.inBook).toBe(true);
    expect(t.transposed).toBe(true);
    expect(t.bookPlies).toBe(1);
    expect(t.lastBookKey).toBe(keyAfterSan(rootKey(c), 'Nf6 c4 e6 Nc3'));
    expect(t.steps.map((s) => s.inBook)).toEqual([true, false, true, true]);
  });

  it('reports out of book after N moves', () => {
    const c = setup();
    const t = traceLine(c, rootKey(c), ucis(rootKey(c), 'Nf6 c4 g6 Nc3'));
    expect(t.inBook).toBe(false);
    expect(t.bookPlies).toBe(2);
    expect(t.lastBookKey).toBe(keyAfterSan(rootKey(c), 'Nf6 c4'));
  });

  it('counts a return to the book after leaving it as transposed', () => {
    const c = createCourse({ title: 'x', side: 'white' });
    addSan(c, 'd4 Nf6 c4 e6');
    const t = traceLine(c, rootKey(c), ucis(rootKey(c), 'c4 e6 d4 Nf6'));
    expect(t).toMatchObject({ inBook: true, transposed: true, bookPlies: 0 });
  });
});

describe('navigation helpers', () => {
  it('resolvePath follows book edges and stops at the first unknown move', () => {
    const c = d4Course();
    addSan(c, 'Nf6 c4 e6');
    const r = resolvePath(c, ['g8f6', 'c2c4', 'b7b6', 'e7e6']);
    expect(r.edges.map((e) => e.san)).toEqual(['Nf6', 'c4']);
    expect(r.keys).toHaveLength(3);
  });

  it('autoAdvanceEdge picks the main repertoire move only when the repertoire side is to move', () => {
    const c = d4Course();
    addSan(c, 'Nf6 c4');
    addSan(c, 'Nf6 Nf3');
    const afterNf6 = keyAfterSan(rootKey(c), 'Nf6');
    expect(autoAdvanceEdge(c, afterNf6)?.san).toBe('c4');
    setMainMove(c, afterNf6, 'g1f3');
    expect(autoAdvanceEdge(c, afterNf6)?.san).toBe('Nf3');
    expect(autoAdvanceEdge(c, rootKey(c))).toBeUndefined();
  });

  it('builds a Lichess analysis URL', () => {
    expect(lichessAnalysisUrl('8/8/8/4k3/8/8/4P3/4K3 w - -')).toBe(
      'https://lichess.org/analysis/8/8/8/4k3/8/8/4P3/4K3_w_-_-_0_1',
    );
  });
});

describe('transpositions', () => {
  // 1.d4 d5 2.Nf3 Nf6 is stored; 1.d4 Nf6 2.Nf3 is stored; 2...d5 is not.
  const setup = () => {
    const c = d4Course();
    addSan(c, 'd5 Nf3 Nf6 g3');
    addSan(c, 'Nf6 Nf3 g6');
    setPositionNote(c, keyAfterSan(rootKey(c), 'd5 Nf3 Nf6'), 'Grünfeld reversed territory');
    return c;
  };

  it('finds legal moves into book positions that are not stored as edges', () => {
    const c = setup();
    const k = keyAfterSan(rootKey(c), 'Nf6 Nf3');
    const t = transpositionMoves(c, k);
    expect(t.map((e) => e.san)).toEqual(['d5']);
    expect(t[0]).toMatchObject({ transposition: true, to: keyAfterSan(rootKey(c), 'd5 Nf3 Nf6') });
    expect(c.positions[t[0]!.to]?.note).toBe('Grünfeld reversed territory');
    // Stored edges are not repeated.
    expect(transpositionMoves(c, keyAfterSan(rootKey(c), 'd5 Nf3'))).toEqual([]);
  });

  it('resolvePath keeps the user move order through a transposition', () => {
    const c = setup();
    const line = ucis(rootKey(c), 'Nf6 Nf3 d5 g3');
    const r = resolvePath(c, line);
    expect(r.edges.map((e) => e.san)).toEqual(['Nf6', 'Nf3', 'd5', 'g3']);
    expect(r.edges.map((e) => isTransposition(e))).toEqual([false, false, true, false]);
    expect(r.keys.at(-1)).toBe(keyAfterSan(rootKey(c), 'd5 Nf3 Nf6 g3'));
  });

  it('does not follow moves that leave the book', () => {
    const c = setup();
    const r = resolvePath(c, ucis(rootKey(c), 'Nf6 Nf3 c5'));
    expect(r.edges).toHaveLength(2);
  });

  it('includes castling once, in standard notation', () => {
    const c = createCourse({ title: 'x', side: 'white', rootLine: 'e4 e5 Nf3 Nc6 Bc4 Bc5' });
    addSan(c, 'O-O Nf6 d3');
    addSan(c, 'd3 Nf6');
    const t = transpositionMoves(c, keyAfterSan(rootKey(c), 'd3 Nf6'));
    expect(t.map((e) => [e.san, e.uci])).toEqual([['O-O', 'e1g1']]);
  });
});

import { describe, expect, it } from 'vitest';
import {
  createCourse,
  rootKey,
  setEdgeNote,
  setEdgeTags,
  setPositionNote,
  setPositionTags,
} from '../../src/core/course';
import { CourseFileError, courseFileName, parseCourseFile, serializeCourse } from '../../src/core/course-file';
import { addSan, keyAfterSan } from './helpers';

function sample() {
  const c = createCourse({ title: '1.d4 Repertoire', side: 'white', rootLine: '1.d4' });
  addSan(c, 'Nf6 c4 e6 Nc3 Bb4');
  addSan(c, 'd5 c4 e6 Nc3');
  addSan(c, 'e6 c4 Nf6');
  const root = rootKey(c);
  setEdgeNote(c, root, 'g8f6', 'Most flexible.');
  setEdgeTags(c, root, 'g8f6', ['main line']);
  setPositionNote(c, keyAfterSan(root, 'Nf6 c4 e6'), '## Plans\n\n- Nc3 for the Nimzo\n- Nf3 for the QID');
  setPositionTags(c, keyAfterSan(root, 'Nf6 c4 e6 Nc3 Bb4'), ['critical']);
  c.analyses.push({
    id: 'a1',
    fromKey: root,
    title: 'test',
    pgn: '[FEN "x"]\n\n1... c5 *',
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  });
  return c;
}

describe('course file', () => {
  it('export then import gives an identical course', () => {
    const c = sample();
    const text = serializeCourse(c);
    const back = parseCourseFile(text);
    expect(back).toEqual(JSON.parse(text));
    expect(serializeCourse(back)).toBe(text);
  });

  it('writes sorted keys with 2-space indent', () => {
    const text = serializeCourse(sample());
    const top = Object.keys(JSON.parse(text));
    expect(top).toEqual([...top].sort());
    expect(text).toMatch(/^\{\n {2}"analyses"/);
    expect(text.endsWith('\n')).toBe(true);
  });

  it('is stable regardless of insertion order of edges', () => {
    const a = sample();
    const b = structuredClone(a);
    for (const list of Object.values(b.edges)) list.reverse();
    expect(serializeCourse(b)).toBe(serializeCourse(a));
  });

  it('rejects files that are not courses', () => {
    expect(() => parseCourseFile('nope')).toThrow(CourseFileError);
    expect(() => parseCourseFile('{"format":"other"}')).toThrow(/Not a chessrep/);
    expect(() => parseCourseFile(JSON.stringify({ ...sample(), version: 2 }))).toThrow(/version/);
  });

  it('rejects illegal or inconsistent edges', () => {
    const c = sample();
    const root = rootKey(c);
    const bad = structuredClone(c);
    bad.edges[root]![0]!.uci = 'e2e4';
    expect(() => parseCourseFile(JSON.stringify(bad))).toThrow(/Illegal move/);
    const wrongTo = structuredClone(c);
    wrongTo.edges[root]![0]!.to = root;
    expect(() => parseCourseFile(JSON.stringify(wrongTo))).toThrow(/points to/);
  });

  it('rejects keys that are not normalised', () => {
    const c = sample();
    const raw = JSON.parse(serializeCourse(c));
    raw.positions['rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq d3'] = { note: 'x', tags: [] };
    expect(() => parseCourseFile(JSON.stringify(raw))).toThrow(/not normalised/);
  });

  it('makes a file name from the title', () => {
    expect(courseFileName(sample())).toBe('1-d4-repertoire.chessrep.json');
  });
});

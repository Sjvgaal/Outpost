import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { applyOps, diffCourse } from '../../src/core/sync-ops';
import { createCourse, deleteEdge, rootKey, setEdgeNote, setMainMove, setPositionNote } from '../../src/core/course';
import { canonicalCourse } from '../../src/core/course-file';
import type { Course } from '../../src/core/types';
import { addSan, keyAfterSan } from './helpers';

interface Vector {
  name: string;
  course: Course;
  stamps: Record<string, number>;
  ops: Parameters<typeof applyOps>[1];
  expected: Course;
  expectedStamps: Record<string, number>;
}

const { vectors } = JSON.parse(
  readFileSync(new URL('../../../testdata/sync-vectors.json', import.meta.url), 'utf8'),
) as {
  vectors: Vector[];
};

describe('sync ops: shared vectors (also checked by the backend)', () => {
  for (const v of vectors) {
    it(v.name, () => {
      const course = structuredClone(v.course);
      const stamps = { ...v.stamps };
      applyOps(course, v.ops, stamps);
      expect(course).toEqual(v.expected);
      expect(stamps).toEqual(v.expectedStamps);
    });
  }
});

const content = (c: Course) => {
  const x = structuredClone(canonicalCourse(c)) as Partial<Course>;
  delete x.updatedAt;
  return x;
};

describe('diffCourse', () => {
  const sample = () => {
    const c = createCourse({ title: 'x', side: 'white', rootLine: '1.d4' });
    addSan(c, 'd5 c4 e6 Nc3');
    addSan(c, 'Nf6 c4');
    return c;
  };

  it('apply(diff(a, b), a) gives b', () => {
    const a = sample();
    const b = structuredClone(a);
    b.title = 'Renamed';
    setPositionNote(b, keyAfterSan(rootKey(b), 'd5'), 'QGD');
    setEdgeNote(b, rootKey(b), 'g8f6', 'Indian');
    setMainMove(b, rootKey(b), 'g8f6');
    addSan(b, 'f5 g3');
    deleteEdge(b, keyAfterSan(rootKey(b), 'd5 c4'), 'e7e6');
    b.analyses.push({ id: 'z', fromKey: rootKey(b), title: 't', pgn: '*', createdAt: 'x', updatedAt: 'x' });
    const ops = diffCourse(a, b, 1000);
    const merged = structuredClone(a);
    applyOps(merged, ops);
    expect(content(merged)).toEqual(content(b));
  });

  it('is empty for equal courses', () => {
    const a = sample();
    expect(diffCourse(a, structuredClone(a), 1)).toEqual([]);
  });

  it('merges edits to different items from two devices', () => {
    const base = sample();
    const ipad = structuredClone(base);
    const desktop = structuredClone(base);
    setPositionNote(ipad, keyAfterSan(rootKey(ipad), 'd5'), 'from the iPad');
    setPositionNote(desktop, keyAfterSan(rootKey(desktop), 'Nf6'), 'from the desktop');
    const server = structuredClone(base);
    const stamps: Record<string, number> = {};
    applyOps(server, diffCourse(base, ipad, 100), stamps);
    applyOps(server, diffCourse(base, desktop, 90), stamps);
    expect(server.positions[keyAfterSan(rootKey(server), 'd5')]?.note).toBe('from the iPad');
    expect(server.positions[keyAfterSan(rootKey(server), 'Nf6')]?.note).toBe('from the desktop');
  });

  it('last write wins on the same item, by edit time not arrival order', () => {
    const base = sample();
    const k = keyAfterSan(rootKey(base), 'd5');
    const early = structuredClone(base);
    const late = structuredClone(base);
    setPositionNote(early, k, 'written first');
    setPositionNote(late, k, 'written last');
    const server = structuredClone(base);
    const stamps: Record<string, number> = {};
    applyOps(server, diffCourse(base, late, 200), stamps);
    applyOps(server, diffCourse(base, early, 100), stamps); // arrives later (was offline)
    expect(server.positions[k]?.note).toBe('written last');
  });
});

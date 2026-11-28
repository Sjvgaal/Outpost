import { describe, expect, it } from 'vitest';
import { createCourse, rootKey, setEdgeNote, setPositionNote, setPositionTags } from '../../src/core/course';
import { backlinks, findIdea, normalizeTitle, search, snippet, wikilinks, type Idea } from '../../src/core/ideas';
import { addSan, keyAfterSan } from './helpers';

const idea = (title: string, body = '', extra: Partial<Idea> = {}): Idea => ({
  id: title.toLowerCase().replace(/\W+/g, '-'),
  title,
  body,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  ...extra,
});

function course() {
  const c = createCourse({ title: 'QGD', side: 'white', rootLine: '1.d4' });
  addSan(c, 'd5 c4 e6 Nc3 Nf6 cxd5 exd5');
  const root = rootKey(c);
  setPositionNote(
    c,
    keyAfterSan(root, 'd5 c4 e6 Nc3 Nf6 cxd5 exd5'),
    'Carlsbad structure: go for the [[Minority attack]] with b4-b5.',
  );
  setEdgeNote(c, keyAfterSan(root, 'd5 c4'), 'e7e6', 'Solid. See [[minority  attack|the plan]] later.');
  setPositionNote(c, keyAfterSan(root, 'd5'), 'Queen pawn openings, IQP ideas too: [[IQP plans]]');
  setPositionTags(c, keyAfterSan(root, 'd5 c4'), ['critical']);
  return c;
}

describe('wikilinks', () => {
  it('finds linked titles, normalised and unique', () => {
    expect(wikilinks('See [[Minority attack]] and [[ minority   attack |it]] and [[IQP plans]].')).toEqual([
      'minority attack',
      'iqp plans',
    ]);
    expect(wikilinks('no links [here] or [[]]')).toEqual([]);
    expect(normalizeTitle('  IQP   Plans ')).toBe('iqp plans');
  });

  it('finds an idea by title, ignoring case and deleted ones', () => {
    const ideas = [idea('Minority attack'), idea('IQP plans', '', { deleted: true })];
    expect(findIdea(ideas, 'minority ATTACK')?.title).toBe('Minority attack');
    expect(findIdea(ideas, 'IQP plans')).toBeUndefined();
  });
});

describe('backlinks', () => {
  it('lists every position, move and idea that links to an idea', () => {
    const c = course();
    const ideas = [idea('Minority attack', 'b4-b5'), idea('Carlsbad', 'Typical plan: [[Minority attack]].')];
    const refs = backlinks('Minority Attack', [c], ideas);
    expect(refs.map((r) => r.kind).sort()).toEqual(['idea', 'move', 'position']);
    const pos = refs.find((r) => r.kind === 'position')!;
    expect(pos.kind === 'position' && pos.line).toBe('1. d4 d5 2. c4 e6 3. Nc3 Nf6 4. cxd5 exd5');
    expect(pos.kind === 'position' && pos.path).toHaveLength(7);
    // The idea itself is not its own backlink.
    expect(backlinks('Carlsbad', [c], ideas)).toEqual([]);
  });
});

describe('search', () => {
  it('finds all words in any order across notes and ideas, idea titles first', () => {
    const c = course();
    const ideas = [idea('Minority attack', 'Pawns to b4 and b5 against the Carlsbad structure.')];
    const hits = search('carlsbad minority', [c], ideas);
    expect(hits.map((h) => h.ref.kind)).toEqual(['idea', 'position']);
    expect(hits[1]!.snippet).toContain('«Carlsbad»');
    expect(search('nothing like this', [c], ideas)).toEqual([]);
  });

  it('searches tags with #', () => {
    const hits = search('#crit', [course()], []);
    expect(hits).toHaveLength(1);
    expect(hits[0]!.tag).toBe('critical');
  });

  it('makes snippets around the match', () => {
    expect(snippet('a'.repeat(100) + 'MATCH' + 'b'.repeat(100), 100, 5, 10)).toBe('…aaaaaaaaaa«MATCH»bbbbbbbbbb…');
  });
});

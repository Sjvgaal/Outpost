import { describe, expect, it } from 'vitest';
import { createCourse, rootKey } from '../../src/core/course';
import { mergeCards, schedule, worse, isDue, type Card } from '../../src/core/srs';
import { cardPositions, counts, pickOpponentMove, pressure } from '../../src/core/trainer';
import { addSan, keyAfterSan } from './helpers';

const now = new Date('2026-12-01T12:00:00Z');
const days = (n: number) => new Date(now.getTime() + n * 86_400_000);

describe('SM-2 scheduling', () => {
  it('grows the interval on good answers', () => {
    let c = schedule(undefined, 'k', 'good', now);
    expect(c).toMatchObject({ interval: 1, reps: 1, lapses: 0, ease: 2.5 });
    c = schedule(c, 'k', 'good', days(1));
    expect(c.interval).toBe(3);
    c = schedule(c, 'k', 'good', days(4));
    expect(c.interval).toBe(7.5);
    expect(c.due).toBe(new Date(days(4).getTime() + 7.5 * 86_400_000).toISOString());
  });

  it('relearns soon after a miss and counts the lapse', () => {
    const learned = schedule(schedule(undefined, 'k', 'good', now), 'k', 'good', days(1));
    const missed = schedule(learned, 'k', 'again', days(4));
    expect(missed).toMatchObject({ interval: 0, reps: 0, lapses: 1, ease: 2.3 });
    expect(new Date(missed.due).getTime() - days(4).getTime()).toBe(10 * 60_000);
    // A first-ever miss is not a lapse.
    expect(schedule(undefined, 'k', 'again', now).lapses).toBe(0);
  });

  it('hard answers lower the ease but still advance', () => {
    const c = schedule(schedule(undefined, 'k', 'good', now), 'k', 'hard', days(1));
    expect(c).toMatchObject({ reps: 2, ease: 2.35 });
    expect(c.interval).toBeGreaterThanOrEqual(1);
  });

  it('never drops ease below 1.3', () => {
    let c: Card | undefined;
    for (let i = 0; i < 20; i++) c = schedule(c, 'k', 'again', now);
    expect(c!.ease).toBe(1.3);
  });

  it('due, worse and merge', () => {
    const c = schedule(undefined, 'k', 'good', now);
    expect(isDue(c, now)).toBe(false);
    expect(isDue(c, days(2))).toBe(true);
    expect(isDue(undefined, now)).toBe(true);
    expect(worse('good', 'hard')).toBe('hard');
    expect(worse('again', 'good')).toBe('again');
    const older = { ...c, updatedAt: '2026-01-01T00:00:00Z', reps: 9 };
    expect(mergeCards({ k: older }, { k: c }).k).toBe(c);
    expect(mergeCards({ k: c }, { k: older }).k).toBe(c);
  });
});

describe('trainer lines', () => {
  // White course: after 1.d4, Black's replies d5/Nf6; White's prepared answers.
  const course = () => {
    const c = createCourse({ title: 'x', side: 'white', rootLine: '1.d4' });
    addSan(c, 'd5 c4 e6 Nc3');
    addSan(c, 'd5 c4 c6 Nf3');
    addSan(c, 'Nf6 c4');
    return c;
  };

  it('cards are the positions where the repertoire side must move', () => {
    const c = course();
    const root = rootKey(c);
    expect(cardPositions(c, root).sort()).toEqual(
      [
        keyAfterSan(root, 'd5'),
        keyAfterSan(root, 'Nf6'),
        keyAfterSan(root, 'd5 c4 e6'),
        keyAfterSan(root, 'd5 c4 c6'),
      ].sort(),
    );
    // A subtree only has its own cards.
    expect(cardPositions(c, keyAfterSan(root, 'Nf6'))).toEqual([keyAfterSan(root, 'Nf6')]);
  });

  it('counts due and new cards', () => {
    const c = course();
    const root = rootKey(c);
    const cards = {
      [keyAfterSan(root, 'd5')]: schedule(undefined, keyAfterSan(root, 'd5'), 'good', days(-5)),
      [keyAfterSan(root, 'Nf6')]: schedule(undefined, keyAfterSan(root, 'Nf6'), 'good', now),
    };
    expect(counts(c, root, cards, now)).toEqual({ total: 4, due: 1, fresh: 2 });
  });

  it('steers the opponent towards lines with due cards', () => {
    const c = course();
    const root = rootKey(c);
    // Everything learned and not due, except the line after 1...d5 2.c4 c6.
    const cards = Object.fromEntries(cardPositions(c, root).map((k) => [k, schedule(undefined, k, 'good', now)]));
    const due = keyAfterSan(root, 'd5 c4 c6');
    cards[due] = { ...schedule(undefined, due, 'again', days(-1)), lapses: 3 };
    const weigh = pressure(c, cards, now, false);
    expect(weigh(keyAfterSan(root, 'd5'))).toBeGreaterThan(weigh(keyAfterSan(root, 'Nf6')));
    let d5 = 0;
    for (let i = 0; i < 100; i++) if (pickOpponentMove(c, root, weigh, i / 100)?.san === 'd5') d5++;
    expect(d5).toBeGreaterThan(80);
    const afterC4 = keyAfterSan(root, 'd5 c4');
    expect(pickOpponentMove(c, afterC4, weigh, 0.5)?.san).toBe('c6');
  });

  it('handles cycles in the graph', () => {
    const c = createCourse({ title: 'x', side: 'white' });
    addSan(c, 'Nf3 Nf6 Ng1 Ng8');
    expect(pressure(c, {}, now, true)(rootKey(c))).toBe(2);
    expect(cardPositions(c, rootKey(c))).toHaveLength(2);
  });
});

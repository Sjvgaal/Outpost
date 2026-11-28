/**
 * Move trainer logic (SPEC §3.4): which positions are cards, and which lines
 * to play. The app plays the opponent's book moves, weighted towards lines
 * with due cards and earlier mistakes.
 */
import { edgesFrom } from './course';
import { turnOfKey, type PositionKey } from './fen-key';
import { isDue, type Card } from './srs';
import type { Course, Edge } from './types';

/** Positions reachable from `start` where the repertoire side must find a book move. */
export function cardPositions(course: Course, start: PositionKey): PositionKey[] {
  const out: PositionKey[] = [];
  const seen = new Set<PositionKey>([start]);
  const queue = [start];
  while (queue.length) {
    const key = queue.shift()!;
    const edges = course.edges[key] ?? [];
    if (edges.length && turnOfKey(key) === course.side) out.push(key);
    for (const e of edges) {
      if (!seen.has(e.to)) {
        seen.add(e.to);
        queue.push(e.to);
      }
    }
  }
  return out;
}

export interface TrainerCounts {
  total: number;
  due: number;
  /** Never trained. */
  fresh: number;
}

export function counts(course: Course, start: PositionKey, cards: Record<PositionKey, Card>, now: Date): TrainerCounts {
  const keys = cardPositions(course, start);
  let due = 0;
  let fresh = 0;
  for (const k of keys) {
    const c = cards[k];
    if (!c) fresh++;
    else if (isDue(c, now)) due++;
  }
  return { total: keys.length, due, fresh };
}

/**
 * How much training is waiting below each position (due cards count most,
 * earlier lapses add to it, new cards a little). Cycles are cut by only
 * following each position once per root.
 */
export function pressure(
  course: Course,
  cards: Record<PositionKey, Card>,
  now: Date,
  allowNew: boolean,
): (key: PositionKey) => number {
  const memo = new Map<PositionKey, number>();
  const visiting = new Set<PositionKey>();
  const weigh = (key: PositionKey): number => {
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    if (visiting.has(key)) return 0;
    visiting.add(key);
    let w = 0;
    const edges = course.edges[key] ?? [];
    if (edges.length && turnOfKey(key) === course.side) {
      const c = cards[key];
      if (!c) w += allowNew ? 1 : 0;
      else if (isDue(c, now)) w += 4 + Math.min(c.lapses, 5);
    }
    for (const e of edges) w += weigh(e.to);
    visiting.delete(key);
    memo.set(key, w);
    return w;
  };
  return weigh;
}

/**
 * The opponent's reply: a book move, chosen with probability proportional to
 * 1 + the training waiting behind it. `rand` is in [0, 1).
 */
export function pickOpponentMove(
  course: Course,
  key: PositionKey,
  weigh: (key: PositionKey) => number,
  rand: number,
): Edge | undefined {
  const edges = edgesFrom(course, key);
  if (!edges.length) return undefined;
  const weights = edges.map((e) => 1 + weigh(e.to) * 3);
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rand * total;
  for (let i = 0; i < edges.length; i++) {
    r -= weights[i]!;
    if (r < 0) return edges[i];
  }
  return edges[edges.length - 1];
}

/** Whether a scope still has anything to train. */
export function hasWork(
  course: Course,
  start: PositionKey,
  cards: Record<PositionKey, Card>,
  now: Date,
  allowNew: boolean,
): boolean {
  const c = counts(course, start, cards, now);
  return c.due > 0 || (allowNew && c.fresh > 0);
}

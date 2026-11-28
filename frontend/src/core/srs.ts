/**
 * Spaced repetition for the move trainer (SPEC §3.4), SM-2 style.
 *
 * One card per position where the repertoire side is to move (keyed by the
 * normalised position key, so transpositions share a card, like notes do).
 */
import type { PositionKey } from './fen-key';

export type Grade = 'again' | 'hard' | 'good';

export interface Card {
  key: PositionKey;
  /** ISO time the card is next due. */
  due: string;
  /** Current interval in days (0 while relearning). */
  interval: number;
  ease: number;
  /** Successful reviews in a row. */
  reps: number;
  lapses: number;
  lastGrade?: Grade;
  /** Edit time: last-write-wins when syncing between devices. */
  updatedAt: string;
}

export interface TrainingDoc {
  courseId: string;
  cards: Record<PositionKey, Card>;
}

const MINUTE = 60_000;
const DAY = 86_400_000;
const MIN_EASE = 1.3;

/** The card after answering with `grade` at `now`. */
export function schedule(card: Card | undefined, key: PositionKey, grade: Grade, now: Date): Card {
  const prev = card ?? { key, due: now.toISOString(), interval: 0, ease: 2.5, reps: 0, lapses: 0, updatedAt: '' };
  let { interval, ease, reps, lapses } = prev;
  let dueMs: number;
  if (grade === 'again') {
    // Relearn soon, in the same session if it continues.
    lapses += card ? 1 : 0;
    reps = 0;
    interval = 0;
    ease = Math.max(MIN_EASE, ease - 0.2);
    dueMs = now.getTime() + 10 * MINUTE;
  } else if (grade === 'hard') {
    reps += 1;
    interval = reps === 1 ? 1 : Math.max(1, Math.round(interval * 1.2 * 10) / 10);
    ease = Math.max(MIN_EASE, ease - 0.15);
    dueMs = now.getTime() + interval * DAY;
  } else {
    reps += 1;
    interval = reps === 1 ? 1 : reps === 2 ? 3 : Math.round(Math.max(interval, 1) * ease * 10) / 10;
    dueMs = now.getTime() + interval * DAY;
  }
  return {
    key,
    due: new Date(dueMs).toISOString(),
    interval,
    ease: Math.round(ease * 100) / 100,
    reps,
    lapses,
    lastGrade: grade,
    updatedAt: now.toISOString(),
  };
}

export function isDue(card: Card | undefined, now: Date): boolean {
  return !card || card.due <= now.toISOString();
}

/** The weaker of two grades (a plan you did not know plus a correct move is still "hard"). */
export function worse(a: Grade, b: Grade): Grade {
  const rank: Record<Grade, number> = { again: 0, hard: 1, good: 2 };
  return rank[a] <= rank[b] ? a : b;
}

/** Merge two versions of a training doc: per card, the later edit wins. */
export function mergeCards(a: Record<PositionKey, Card>, b: Record<PositionKey, Card>): Record<PositionKey, Card> {
  const out: Record<PositionKey, Card> = { ...a };
  for (const [k, card] of Object.entries(b)) {
    const mine = out[k];
    if (!mine || card.updatedAt >= mine.updatedAt) out[k] = card;
  }
  return out;
}

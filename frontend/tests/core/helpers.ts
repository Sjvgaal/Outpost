import { addLine, rootKey } from '../../src/core/course';
import { positionFromKey } from '../../src/core/fen-key';
import { parseSanLine } from '../../src/core/moves';
import type { Course } from '../../src/core/types';

/** Add a SAN line to the course starting at the root (or at `fromKey`). */
export function addSan(course: Course, line: string, fromKey = rootKey(course)) {
  const { moves } = parseSanLine(positionFromKey(fromKey), line);
  addLine(
    course,
    fromKey,
    moves.map((m) => m.uci),
  );
  return moves;
}

/** Key after playing a SAN line from a key. */
export function keyAfterSan(fromKey: string, line: string): string {
  const { moves } = parseSanLine(positionFromKey(fromKey), line);
  return moves.at(-1)?.to ?? fromKey;
}

/** Strip volatile fields so two courses can be compared by content. */
export function contentOf(course: Course) {
  const c = structuredClone(course) as Partial<Course>;
  delete c.id;
  delete c.createdAt;
  delete c.updatedAt;
  for (const p of Object.values(c.positions ?? {})) (p as { updatedAt?: string }).updatedAt = '';
  for (const list of Object.values(c.edges ?? {})) list.sort((a, b) => a.order - b.order);
  return c;
}

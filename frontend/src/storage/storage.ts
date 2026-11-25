/**
 * All persistence goes through this interface (SPEC §4.3). Phase 1 uses the
 * IndexedDB adapter; phase 3 adds a REST ServerAdapter. Components never talk
 * to IndexedDB or fetch directly.
 */
import type { Course, Cover, Side } from '../core/types';

export interface CourseSummary {
  id: string;
  title: string;
  side: Side;
  /** Key of the course root, for the rendered-board cover. */
  rootKey: string;
  positions: number;
  cover: Cover;
  updatedAt: string;
  lastStudiedAt: string | null;
}

export interface Prefs {
  /** Auto-advance through a single (or main) repertoire move. SPEC §11.2: on by default. */
  autoAdvance: boolean;
  showArrows: boolean;
  anchorCollapsed: boolean;
}

export const DEFAULT_PREFS: Prefs = {
  autoAdvance: true,
  showArrows: true,
  anchorCollapsed: false,
};

export interface Storage {
  listCourses(): Promise<CourseSummary[]>;
  getCourse(id: string): Promise<Course | undefined>;
  putCourse(course: Course): Promise<void>;
  deleteCourse(id: string): Promise<void>;
  markStudied(id: string): Promise<void>;
  getPrefs(): Promise<Prefs>;
  setPrefs(prefs: Prefs): Promise<void>;
}

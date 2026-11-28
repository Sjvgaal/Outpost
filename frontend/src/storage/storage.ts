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
  /** Gap finder: popular explorer moves not in the repertoire (0 = off). */
  gapCount: number;
  /** Engine analysis of the active row. */
  engine: boolean;
  /** Play vs computer defaults (SPEC §11.7: ~2200 Elo, explorer moves while ≥ 20 games). */
  playElo: number;
  playMoveMs: number;
  playStyle: 'human' | 'engine';
  playMinGames: number;
}

export const DEFAULT_PREFS: Prefs = {
  autoAdvance: true,
  showArrows: true,
  anchorCollapsed: false,
  gapCount: 5,
  engine: false,
  playElo: 2200,
  playMoveMs: 1000,
  playStyle: 'human',
  playMinGames: 20,
};

export interface ExplorerCacheEntry {
  /** db + parameters + position key. */
  key: string;
  fetchedAt: string;
  data: unknown;
}

export interface Storage {
  listCourses(): Promise<CourseSummary[]>;
  getCourse(id: string): Promise<Course | undefined>;
  putCourse(course: Course): Promise<void>;
  deleteCourse(id: string): Promise<void>;
  markStudied(id: string): Promise<void>;
  getPrefs(): Promise<Prefs>;
  setPrefs(prefs: Prefs): Promise<void>;
  getExplorerCache(key: string): Promise<ExplorerCacheEntry | undefined>;
  putExplorerCache(entry: ExplorerCacheEntry): Promise<void>;
}

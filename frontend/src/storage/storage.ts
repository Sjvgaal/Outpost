/**
 * All persistence goes through this interface (SPEC §4.3). Phase 1 uses the
 * IndexedDB adapter; phase 3 adds a REST ServerAdapter. Components never talk
 * to IndexedDB or fetch directly.
 */
import type { Course, Cover, Side } from '../core/types';
import type { GameAccount, GameRecord, GameSource, GamesPeriod, Speed } from '../core/games';
import type { Card } from '../core/srs';
import type { Idea } from '../core/ideas';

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
  /** "My games" filters, used on the course page and in the report. */
  gamesSpeeds: Speed[];
  gamesRatedOnly: boolean;
  /** Only count games from this period (the last N months, or since gamesFrom). */
  gamesPeriod: GamesPeriod;
  gamesFrom: string;
  /** Online games, over-the-board games, or both. */
  gamesSource: GameSource;
  /** The opening tree last looked at (its address), so "Opening tree" opens it again. */
  treeLast: string;
  showMyGames: boolean;
  /** Appearance: follow the system, or force light or dark. */
  colorMode: ColorMode;
  /** Colour theme (accent and board colours), see lib/theme.ts. */
  theme: ThemeId;
  /** Course page row layout: board | notes | side rail, or stats under the board. */
  rowLayout: RowLayout;
}

export type ColorMode = 'system' | 'light' | 'dark';
export type ThemeId = 'classic' | 'sage' | 'ocean' | 'clay';
export type RowLayout = 'rail' | 'column';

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
  gamesSpeeds: ['bullet', 'blitz', 'rapid', 'classical', 'correspondence'],
  gamesRatedOnly: false,
  gamesPeriod: 'all',
  gamesFrom: '',
  gamesSource: 'all',
  treeLast: '',
  showMyGames: true,
  colorMode: 'system',
  theme: 'classic',
  rowLayout: 'rail',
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
  listAccounts(): Promise<GameAccount[]>;
  putAccount(account: GameAccount): Promise<void>;
  /** Deletes the account and its games. */
  deleteAccount(id: string): Promise<void>;
  putGames(games: GameRecord[]): Promise<void>;
  /** Removes one imported (PGN) game, e.g. an over-the-board game entered by mistake. */
  deleteGame(id: string): Promise<void>;
  /** Games, optionally only those where you played `color`. */
  listGames(color?: Side): Promise<GameRecord[]>;
  /** The games of one account (e.g. a scouted player). */
  listAccountGames(accountId: string): Promise<GameRecord[]>;
  countGames(accountId: string): Promise<number>;
  /** Your notes on positions of one game, keyed by position key (kept apart from course notes). */
  getGameNotes(gameId: string): Promise<Record<string, string>>;
  setGameNote(gameId: string, key: string, note: string): Promise<void>;
  /** Trainer cards of a course (kept apart from the course; never exported). */
  getCards(courseId: string): Promise<Record<string, Card>>;
  /** Store updated cards (merged per card, later edit wins) and queue them for sync. */
  putCards(courseId: string, cards: Card[]): Promise<void>;
  /** Idea notes (not deleted ones). */
  listIdeas(): Promise<Idea[]>;
  putIdea(idea: Idea): Promise<void>;
  /** Deletes an idea (kept as a tombstone so the deletion syncs). */
  deleteIdea(id: string): Promise<void>;
}

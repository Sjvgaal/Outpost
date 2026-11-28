/** IndexedDB adapter (phase 1). */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { positionCount, rootKey } from '../core/course';
import type { Course, Side } from '../core/types';
import type { GameAccount, GameRecord } from '../core/games';
import { DEFAULT_PREFS, type CourseSummary, type ExplorerCacheEntry, type Prefs, type Storage } from './storage';

interface ChessrepDB extends DBSchema {
  courses: { key: string; value: Course };
  courseMeta: { key: string; value: CourseSummary };
  prefs: { key: string; value: Prefs };
  /** Phase 2: key + database + parameters → response. */
  explorerCache: { key: string; value: ExplorerCacheEntry };
  /** Phase 4: per course and edge SRS state. */
  training: { key: string; value: unknown };
  accounts: { key: string; value: GameAccount };
  games: { key: string; value: GameRecord; indexes: { accountId: string; myColor: string } };
}

function summarize(course: Course, lastStudiedAt: string | null): CourseSummary {
  return {
    id: course.id,
    title: course.title,
    side: course.side,
    rootKey: rootKey(course),
    positions: positionCount(course),
    cover: course.cover,
    updatedAt: course.updatedAt,
    lastStudiedAt,
  };
}

export class LocalStorageAdapter implements Storage {
  private db: Promise<IDBPDatabase<ChessrepDB>>;

  constructor(name = 'chessrep') {
    this.db = openDB<ChessrepDB>(name, 2, {
      upgrade(db, oldVersion) {
        if (oldVersion < 1) {
          db.createObjectStore('courses', { keyPath: 'id' });
          db.createObjectStore('courseMeta', { keyPath: 'id' });
          db.createObjectStore('prefs');
          db.createObjectStore('explorerCache', { keyPath: 'key' });
          db.createObjectStore('training');
        }
        if (oldVersion < 2) {
          db.createObjectStore('accounts', { keyPath: 'id' });
          const games = db.createObjectStore('games', { keyPath: 'id' });
          games.createIndex('accountId', 'accountId');
          games.createIndex('myColor', 'myColor');
        }
      },
    });
  }

  async listCourses(): Promise<CourseSummary[]> {
    const all = await (await this.db).getAll('courseMeta');
    const studied = (s: CourseSummary) => s.lastStudiedAt ?? s.updatedAt;
    return all.sort((a, b) => studied(b).localeCompare(studied(a)));
  }

  async getCourse(id: string): Promise<Course | undefined> {
    return (await this.db).get('courses', id);
  }

  async putCourse(course: Course): Promise<void> {
    const db = await this.db;
    const tx = db.transaction(['courses', 'courseMeta'], 'readwrite');
    const prev = await tx.objectStore('courseMeta').get(course.id);
    await Promise.all([
      tx.objectStore('courses').put(course),
      tx.objectStore('courseMeta').put(summarize(course, prev?.lastStudiedAt ?? null)),
      tx.done,
    ]);
  }

  async deleteCourse(id: string): Promise<void> {
    const db = await this.db;
    const tx = db.transaction(['courses', 'courseMeta'], 'readwrite');
    await Promise.all([tx.objectStore('courses').delete(id), tx.objectStore('courseMeta').delete(id), tx.done]);
  }

  async markStudied(id: string): Promise<void> {
    const db = await this.db;
    const meta = await db.get('courseMeta', id);
    if (meta) await db.put('courseMeta', { ...meta, lastStudiedAt: new Date().toISOString() });
  }

  async getPrefs(): Promise<Prefs> {
    const stored = await (await this.db).get('prefs', 'prefs');
    return { ...DEFAULT_PREFS, ...stored };
  }

  async setPrefs(prefs: Prefs): Promise<void> {
    await (await this.db).put('prefs', prefs, 'prefs');
  }

  async getExplorerCache(key: string): Promise<ExplorerCacheEntry | undefined> {
    return (await this.db).get('explorerCache', key);
  }

  async putExplorerCache(entry: ExplorerCacheEntry): Promise<void> {
    await (await this.db).put('explorerCache', entry);
  }

  async listAccounts(): Promise<GameAccount[]> {
    const all = await (await this.db).getAll('accounts');
    return all.sort((a, b) => a.addedAt.localeCompare(b.addedAt));
  }

  async putAccount(account: GameAccount): Promise<void> {
    await (await this.db).put('accounts', account);
  }

  async deleteAccount(id: string): Promise<void> {
    const db = await this.db;
    const tx = db.transaction(['accounts', 'games'], 'readwrite');
    await tx.objectStore('accounts').delete(id);
    let cursor = await tx.objectStore('games').index('accountId').openKeyCursor(IDBKeyRange.only(id));
    while (cursor) {
      await tx.objectStore('games').delete(cursor.primaryKey);
      cursor = await cursor.continue();
    }
    await tx.done;
  }

  async putGames(games: GameRecord[]): Promise<void> {
    const db = await this.db;
    const tx = db.transaction('games', 'readwrite');
    await Promise.all([...games.map((g) => tx.store.put(g)), tx.done]);
  }

  async listGames(color?: Side): Promise<GameRecord[]> {
    const db = await this.db;
    return color ? db.getAllFromIndex('games', 'myColor', color) : db.getAll('games');
  }

  async countGames(accountId: string): Promise<number> {
    return (await this.db).countFromIndex('games', 'accountId', accountId);
  }
}

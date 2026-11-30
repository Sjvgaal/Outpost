/** IndexedDB adapter (phase 1). */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { positionCount, rootKey } from '../core/course';
import type { Course, Side } from '../core/types';
import type { GameAccount, GameRecord } from '../core/games';
import { mergeCards, type Card } from '../core/srs';
import type { Idea } from '../core/ideas';
import { DEFAULT_PREFS, type CourseSummary, type ExplorerCacheEntry, type Prefs, type Storage } from './storage';

interface ChessrepDB extends DBSchema {
  courses: { key: string; value: Course };
  courseMeta: { key: string; value: CourseSummary };
  prefs: { key: string; value: Prefs };
  /** Phase 2: key + database + parameters → response. */
  explorerCache: { key: string; value: ExplorerCacheEntry };
  /** Trainer cards per course (out-of-line key: the course id). */
  training: { key: string; value: LocalTraining };
  accounts: { key: string; value: GameAccount };
  /** Sync: the last version of each course the server confirmed. */
  syncBase: { key: string; value: SyncBase };
  /** Sync: small key-value state (course deletions still to send). */
  syncMeta: { key: string; value: unknown };
  /** Notes on positions of your games: game id → position key → Markdown. */
  gameNotes: { key: string; value: Record<string, string> };
  /** Idea notes, tombstones included. */
  ideas: { key: string; value: Idea };
  games: { key: string; value: GameRecord; indexes: { accountId: string; myColor: string } };
}

export interface LocalTraining {
  courseId: string;
  cards: Record<string, Card>;
  /** Card keys changed here since the last sync. */
  pending: string[];
  /** Last server revision merged in. */
  revision: number;
}

export interface SyncBase {
  id: string;
  course: Course;
  revision: number;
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
  private name: string;
  private opened: Promise<IDBPDatabase<ChessrepDB>> | undefined;

  /** `name`: the IndexedDB database; with a server each user gets their own (see `use`). */
  constructor(name = 'chessrep') {
    this.name = name;
  }

  /** Choose the database before first use (the sync engine does, once it knows who is logged in). */
  use(name: string): void {
    if (this.opened && name !== this.name) throw new Error('LocalStorageAdapter: database already open');
    this.name = name;
  }

  private get db(): Promise<IDBPDatabase<ChessrepDB>> {
    this.opened ??= openDB<ChessrepDB>(this.name, 5, {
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
        if (oldVersion < 3) {
          db.createObjectStore('syncBase', { keyPath: 'id' });
          db.createObjectStore('syncMeta');
        }
        if (oldVersion < 4) db.createObjectStore('gameNotes');
        if (oldVersion < 5) db.createObjectStore('ideas', { keyPath: 'id' });
      },
    });
    return this.opened;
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
    const tx = db.transaction(['accounts', 'games', 'gameNotes'], 'readwrite');
    await tx.objectStore('accounts').delete(id);
    let cursor = await tx.objectStore('games').index('accountId').openKeyCursor(IDBKeyRange.only(id));
    while (cursor) {
      await tx.objectStore('games').delete(cursor.primaryKey);
      await tx.objectStore('gameNotes').delete(cursor.primaryKey as string);
      cursor = await cursor.continue();
    }
    await tx.done;
  }

  async putGames(games: GameRecord[]): Promise<void> {
    const db = await this.db;
    const tx = db.transaction('games', 'readwrite');
    await Promise.all([...games.map((g) => tx.store.put(g)), tx.done]);
  }

  async deleteGame(id: string): Promise<void> {
    await this.deleteGames([id]);
  }

  /** Removes games (and your notes on them), and updates their accounts' game counts. */
  async deleteGames(ids: readonly string[]): Promise<void> {
    if (!ids.length) return;
    const db = await this.db;
    const tx = db.transaction(['accounts', 'games', 'gameNotes'], 'readwrite');
    const touched = new Set<string>();
    for (const id of ids) {
      const g = await tx.objectStore('games').get(id);
      if (!g) continue;
      touched.add(g.accountId);
      await tx.objectStore('games').delete(id);
      await tx.objectStore('gameNotes').delete(id);
    }
    for (const accountId of touched) {
      const acc = await tx.objectStore('accounts').get(accountId);
      if (!acc) continue;
      const gameCount = await tx.objectStore('games').index('accountId').count(IDBKeyRange.only(accountId));
      await tx.objectStore('accounts').put({ ...acc, gameCount });
    }
    await tx.done;
  }

  async listGames(color?: Side): Promise<GameRecord[]> {
    const db = await this.db;
    return color ? db.getAllFromIndex('games', 'myColor', color) : db.getAll('games');
  }

  async listAccountGames(accountId: string): Promise<GameRecord[]> {
    return (await this.db).getAllFromIndex('games', 'accountId', accountId);
  }

  async countGames(accountId: string): Promise<number> {
    return (await this.db).countFromIndex('games', 'accountId', accountId);
  }

  // -------------------------------------------------------------- sync bookkeeping (used by the sync engine only)

  async getBase(id: string): Promise<SyncBase | undefined> {
    return (await this.db).get('syncBase', id);
  }

  async putBase(base: SyncBase): Promise<void> {
    await (await this.db).put('syncBase', base);
  }

  async deleteBase(id: string): Promise<void> {
    await (await this.db).delete('syncBase', id);
  }

  async pendingDeletes(): Promise<string[]> {
    return ((await (await this.db).get('syncMeta', 'pendingDeletes')) as string[] | undefined) ?? [];
  }

  async setPendingDeletes(ids: string[]): Promise<void> {
    await (await this.db).put('syncMeta', ids, 'pendingDeletes');
  }

  // -------------------------------------------------------------- trainer

  async getTraining(courseId: string): Promise<LocalTraining> {
    return (await (await this.db).get('training', courseId)) ?? { courseId, cards: {}, pending: [], revision: 0 };
  }

  async putTraining(doc: LocalTraining): Promise<void> {
    await (await this.db).put('training', doc, doc.courseId);
  }

  async listTraining(): Promise<LocalTraining[]> {
    return (await this.db).getAll('training');
  }

  async deleteTraining(courseId: string): Promise<void> {
    await (await this.db).delete('training', courseId);
  }

  async getCards(courseId: string): Promise<Record<string, Card>> {
    return (await this.getTraining(courseId)).cards;
  }

  async putCards(courseId: string, cards: Card[]): Promise<void> {
    const doc = await this.getTraining(courseId);
    doc.cards = mergeCards(doc.cards, Object.fromEntries(cards.map((c) => [c.key, c])));
    doc.pending = [...new Set([...doc.pending, ...cards.map((c) => c.key)])];
    await this.putTraining(doc);
  }

  // -------------------------------------------------------------- game notes

  async getGameNotes(gameId: string): Promise<Record<string, string>> {
    return (await (await this.db).get('gameNotes', gameId)) ?? {};
  }

  async setGameNote(gameId: string, key: string, note: string): Promise<void> {
    const db = await this.db;
    const notes = (await db.get('gameNotes', gameId)) ?? {};
    if (note.trim()) notes[key] = note.trimEnd();
    else delete notes[key];
    await db.put('gameNotes', notes, gameId);
    const times = await this.gameNoteTimes();
    times[gameId] = new Date().toISOString();
    await db.put('syncMeta', times, 'gameNoteTimes');
    const pending = await this.pendingGameNotes();
    if (!pending.includes(gameId)) await this.setPendingGameNotes([...pending, gameId]);
  }

  // -------------------------------------------------------------- game sync bookkeeping (server mode)

  /** When each game's notes were last edited (here or, after a pull, elsewhere). */
  async gameNoteTimes(): Promise<Record<string, string>> {
    return ((await (await this.db).get('syncMeta', 'gameNoteTimes')) as Record<string, string> | undefined) ?? {};
  }

  /** Store notes that came from the server. */
  async storeGameNotes(gameId: string, notes: Record<string, string>, updatedAt: string): Promise<void> {
    const db = await this.db;
    await db.put('gameNotes', notes, gameId);
    const times = await this.gameNoteTimes();
    times[gameId] = updatedAt;
    await db.put('syncMeta', times, 'gameNoteTimes');
  }

  async pendingGameNotes(): Promise<string[]> {
    return ((await (await this.db).get('syncMeta', 'pendingGameNotes')) as string[] | undefined) ?? [];
  }

  async setPendingGameNotes(ids: string[]): Promise<void> {
    await (await this.db).put('syncMeta', ids, 'pendingGameNotes');
  }

  /** Server cursor: games up to here are stored on this device. */
  async gamesCursor(): Promise<number> {
    return ((await (await this.db).get('syncMeta', 'gamesCursor')) as number | undefined) ?? 0;
  }

  async setGamesCursor(cursor: number): Promise<void> {
    await (await this.db).put('syncMeta', cursor, 'gamesCursor');
  }

  // -------------------------------------------------------------- idea notes

  /** All ideas including tombstones (for sync). */
  async allIdeas(): Promise<Idea[]> {
    return (await this.db).getAll('ideas');
  }

  async listIdeas(): Promise<Idea[]> {
    return (await this.allIdeas()).filter((i) => !i.deleted).sort((a, b) => a.title.localeCompare(b.title));
  }

  /** Store an idea locally; `pending` marks it for sync. */
  async storeIdea(idea: Idea, pending: boolean): Promise<void> {
    const db = await this.db;
    await db.put('ideas', idea);
    if (pending) {
      const ids = ((await db.get('syncMeta', 'pendingIdeas')) as string[] | undefined) ?? [];
      if (!ids.includes(idea.id)) await db.put('syncMeta', [...ids, idea.id], 'pendingIdeas');
    }
  }

  async pendingIdeas(): Promise<string[]> {
    return ((await (await this.db).get('syncMeta', 'pendingIdeas')) as string[] | undefined) ?? [];
  }

  async setPendingIdeas(ids: string[]): Promise<void> {
    await (await this.db).put('syncMeta', ids, 'pendingIdeas');
  }

  async getIdea(id: string): Promise<Idea | undefined> {
    return (await this.db).get('ideas', id);
  }

  putIdea(idea: Idea): Promise<void> {
    return this.storeIdea(idea, true);
  }

  async deleteIdea(id: string): Promise<void> {
    const idea = await this.getIdea(id);
    if (idea) await this.storeIdea({ ...idea, body: '', deleted: true, updatedAt: new Date().toISOString() }, true);
  }
}

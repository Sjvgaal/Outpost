/**
 * Sync between this device and the backend (SPEC §7, phase 3).
 *
 * Local-first: every read and write goes to IndexedDB, so the app works
 * offline. For each course we keep the *base*: the last version the server
 * confirmed. Syncing sends diff(base, local) as fine-grained ops (merged
 * last-write-wins per item on the server), then adopts the server's merged
 * course. Edits made while a request was in flight are re-applied on top of
 * it, so nothing is lost. Without a backend (plain `npm run dev`) the engine
 * stays in 'local' mode and does nothing.
 *
 * With a server, everything belongs to the logged-in user, and each user has
 * their own IndexedDB database on the device (`chessrep-user-<id>`), chosen
 * before anything is read. The last user is remembered so the app still opens
 * their data offline. Games are downloaded by the server; this device keeps a
 * copy (pulled with a cursor, so nothing is fetched twice).
 */
import { applyOps, diffCourse } from '../core/sync-ops';
import { mergeCards } from '../core/srs';
import { cloneCourse } from '../core/course';
import type { Course } from '../core/types';
import { api, ApiError, deviceCopy, isTombstone, type ServerGameAccount, type User } from './server';
import type { GameRecord } from '../core/games';
import type { LocalStorageAdapter } from './local';

export type SyncStatus = 'starting' | 'local' | 'login' | 'syncing' | 'synced' | 'pending' | 'offline' | 'error';

interface Watcher {
  /**
   * A newer version of the open course arrived (merged on the server). The
   * page replays its own unsaved edits on top of it.
   */
  replace: (course: Course) => void;
}

const FLUSH_DELAY = 1500;
const POLL_INTERVAL = 30_000;
const USER_KEY = 'chessrep.user';

/** The IndexedDB database of one user on this device. */
export const userDatabase = (user: User) => `chessrep-user-${user.id}`;

function rememberedUser(): User | undefined {
  try {
    return (JSON.parse(localStorage.getItem(USER_KEY) ?? 'null') as User | null) ?? undefined;
  } catch {
    return undefined;
  }
}

const editTime = (c: Course) => {
  const t = Date.parse(c.updatedAt);
  return Number.isFinite(t) ? t : Date.now();
};

export class SyncEngine {
  status = $state<SyncStatus>('starting');
  /** Bumped when courses change because of a sync (so lists can refresh). */
  version = $state(0);
  lastError = $state('');
  /** Logged-in user (server mode). */
  user = $state<User | undefined>();
  /** The server lets new people create an account. */
  signupOpen = $state(false);

  private dirty = new Set<string>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | undefined;
  private again = false;
  private watchers = new Map<string, Watcher>();
  private locks = new Map<string, Promise<unknown>>();
  private gameListeners = new Set<() => void>();

  constructor(private local: LocalStorageAdapter) {}

  get serverMode(): boolean {
    return this.status !== 'starting' && this.status !== 'local';
  }

  /** Find the server and the logged-in user, and open their data. Call before anything reads storage. */
  async start(): Promise<void> {
    const health = await api.health();
    const remembered = rememberedUser();
    if (health.kind === 'none' || (health.kind === 'unreachable' && !remembered)) {
      // No server (plain `npm run dev`), or never logged in here: this device only.
      localStorage.removeItem(USER_KEY);
      this.status = 'local';
      return;
    }
    if (health.kind === 'unreachable') {
      // Offline: open the last user's data; sync when the server is back.
      this.useUser(remembered!);
      this.status = 'offline';
      this.listen();
      return;
    }
    this.signupOpen = health.signup;
    let me: User;
    try {
      me = await api.me();
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 401) && remembered) {
        me = remembered; // the server answered, then didn't: carry on offline
      } else {
        this.status = 'login';
        return;
      }
    }
    this.useUser(me);
    this.status = 'syncing';
    this.listen();
    await this.syncAll();
  }

  private useUser(user: User): void {
    this.user = user;
    localStorage.setItem(USER_KEY, JSON.stringify(user));
    this.local.use(userDatabase(user));
  }

  /**
   * Log in (or create an account), then reload: the page starts again with
   * that user's own data, and nothing of a previous user stays in memory.
   */
  async login(username: string, password: string, create = false): Promise<void> {
    const user = create ? await api.signup(username, password) : await api.login(username, password);
    localStorage.setItem(USER_KEY, JSON.stringify(user));
    location.reload();
  }

  /** Log out and reload. This user's data stays on the device for their next login. */
  async logout(): Promise<void> {
    await api.logout().catch(() => undefined);
    localStorage.removeItem(USER_KEY);
    location.reload();
  }

  /** Notified when games arrive or go (downloaded by the server, or removed on another device). */
  onGames(fn: () => void): () => void {
    this.gameListeners.add(fn);
    return () => this.gameListeners.delete(fn);
  }

  /**
   * Run `fn` exclusively for one course: the page's saves and the engine's
   * read-merge-write never interleave.
   */
  lock<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(id) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    this.locks.set(
      id,
      next.catch(() => undefined),
    );
    return next;
  }

  /** Track an open course so newer versions from other devices reach it. */
  watch(id: string, w: Watcher): () => void {
    this.watchers.set(id, w);
    return () => {
      if (this.watchers.get(id) === w) this.watchers.delete(id);
    };
  }

  markDirty(id: string): void {
    this.dirty.add(id);
    if (!this.serverMode || this.status === 'login') return;
    // Show "waiting to sync" from the first keystroke, not only once the save lands.
    if (this.status === 'synced' || this.status === 'error') this.status = 'pending';
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.syncAll(), FLUSH_DELAY);
  }

  /** Game notes changed: send them soon. */
  markGamesDirty(): void {
    this.markTrainingDirty();
  }

  /** Idea notes changed: send them soon. */
  markIdeasDirty(): void {
    this.markTrainingDirty();
  }

  /** Trainer cards changed: send them soon. */
  markTrainingDirty(): void {
    this.beginChange();
    if (!this.serverMode || this.status === 'login') return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.syncAll(), FLUSH_DELAY);
  }

  /** Called before anything else when a course is deleted, so the badge never says "Synced" too early. */
  beginChange(): void {
    if (this.serverMode && (this.status === 'synced' || this.status === 'error')) this.status = 'pending';
  }

  async markDeleted(id: string): Promise<void> {
    this.dirty.delete(id);
    const pending = await this.local.pendingDeletes();
    if (!pending.includes(id)) await this.local.setPendingDeletes([...pending, id]);
    if (this.serverMode && this.status !== 'login') {
      if (this.status === 'synced' || this.status === 'error') this.status = 'pending';
      clearTimeout(this.timer);
      this.timer = setTimeout(() => void this.syncAll(), 200);
    }
  }

  private listening = false;
  private listen(): void {
    if (this.listening || typeof window === 'undefined') return;
    this.listening = true;
    window.addEventListener('online', () => void this.syncAll());
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void this.syncAll();
    });
    setInterval(() => {
      if (document.visibilityState === 'visible') void this.syncAll();
    }, POLL_INTERVAL);
  }

  /** Push local changes and pull remote ones. Concurrent calls coalesce. */
  syncAll(): Promise<void> {
    if (!this.serverMode || this.status === 'login') return Promise.resolve();
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      do {
        this.again = false;
        await this.cycle();
      } while (this.again);
    })().finally(() => (this.running = undefined));
    return this.running;
  }

  private async cycle(): Promise<void> {
    this.status = 'syncing';
    try {
      // 1. Deletions made here.
      for (const id of await this.local.pendingDeletes()) {
        await api.remove(id);
        await this.local.deleteBase(id);
        await this.local.setPendingDeletes((await this.local.pendingDeletes()).filter((x) => x !== id));
      }
      // 2. Local changes (also anything left unsynced from a previous session).
      for (const summary of await this.local.listCourses()) await this.push(summary.id);
      // 3. Changes from other devices.
      const entries = await api.list();
      const deleting = new Set(await this.local.pendingDeletes());
      for (const entry of entries) {
        if (deleting.has(entry.id)) continue; // deleted here meanwhile; sent next cycle
        const base = await this.local.getBase(entry.id);
        if (entry.deleted) {
          if (base || (await this.local.getCourse(entry.id))) {
            await this.local.deleteCourse(entry.id);
            await this.local.deleteBase(entry.id);
            this.version++;
          }
          continue;
        }
        if (base && entry.revision <= base.revision) continue;
        const remote = await api.get(entry.id);
        await this.lock(entry.id, async () => {
          const local = await this.local.getCourse(entry.id);
          // Unpushed local edits: leave it to the next push, which merges properly.
          if (local && base && diffCourse(base.course, local, 0).length) return;
          await this.adopt(remote.course, remote.revision);
        });
      }
      // 4. Trainer cards: push ours, pull newer ones (later edit wins per card).
      await this.syncTraining();
      // 5. Idea notes: the same, per idea.
      await this.syncIdeas();
      // 6. Game accounts, new games (downloaded by the server) and game notes.
      await this.syncGames();
      // Anything edited while this cycle ran is sent by the next one: say so, not "Synced".
      this.status = (await this.hasUnsent()) ? 'pending' : 'synced';
      this.lastError = '';
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) this.status = 'login';
      else if (e instanceof TypeError || (typeof navigator !== 'undefined' && !navigator.onLine))
        this.status = 'offline';
      else {
        this.status = 'error';
        this.lastError = (e as Error).message;
      }
    }
  }

  private async hasUnsent(): Promise<boolean> {
    if (this.dirty.size || (await this.local.pendingDeletes()).length) return true;
    if ((await this.local.pendingIdeas()).length || (await this.local.pendingGameNotes()).length) return true;
    return (await this.local.listTraining()).some((t) => t.pending.length > 0);
  }

  /** Send one course's local changes and adopt the merged result. */
  private async push(id: string): Promise<void> {
    const sent = await this.local.getCourse(id);
    if (!sent) return;
    const base = await this.local.getBase(id);
    let result;
    if (!base) {
      result = await api.put(sent, editTime(sent));
    } else {
      const ops = diffCourse(base.course, sent, editTime(sent));
      if (!ops.length) {
        this.dirty.delete(id);
        return;
      }
      try {
        result = await api.patch(id, ops);
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 404)) throw e;
        result = await api.put(sent, editTime(sent)); // the server lost it (reset or deleted): upload again
      }
    }
    await this.lock(id, async () => {
      // Edits saved while the request was in flight: replay them on top of the merged course.
      const now = await this.local.getCourse(id);
      let merged = result.course;
      if (now && now.updatedAt !== sent.updatedAt) {
        merged = cloneCourse(result.course);
        applyOps(merged, diffCourse(sent, now, editTime(now)));
        merged.updatedAt = now.updatedAt;
      } else {
        this.dirty.delete(id);
      }
      await this.local.putBase({ id, course: result.course, revision: result.revision });
      await this.local.putCourse(merged);
      this.watchers.get(id)?.replace(cloneCourse(merged));
      this.version++;
    });
  }

  private async syncTraining(): Promise<void> {
    for (const doc of await this.local.listTraining()) {
      if (!doc.pending.length) continue;
      const sent = doc.pending.map((k) => doc.cards[k]).filter((c) => !!c);
      const res = await api.trainingPatch(doc.courseId, sent);
      await this.lock(`training:${doc.courseId}`, async () => {
        const now = await this.local.getTraining(doc.courseId);
        const sentAt = new Map(sent.map((c) => [c.key, c.updatedAt]));
        now.cards = mergeCards(res.cards, now.cards);
        // Keep cards that changed again while the request was in flight.
        now.pending = now.pending.filter((k) => sentAt.get(k) !== now.cards[k]?.updatedAt);
        now.revision = res.revision;
        await this.local.putTraining(now);
      });
    }
    const local = new Map((await this.local.listTraining()).map((d) => [d.courseId, d]));
    for (const entry of await api.trainingList()) {
      if ((local.get(entry.courseId)?.revision ?? 0) >= entry.revision) continue;
      const res = await api.trainingGet(entry.courseId);
      await this.lock(`training:${entry.courseId}`, async () => {
        const now = await this.local.getTraining(entry.courseId);
        now.cards = mergeCards(res.cards, now.cards);
        now.revision = res.revision;
        await this.local.putTraining(now);
      });
      this.version++;
    }
  }

  private async syncIdeas(): Promise<void> {
    for (const id of await this.local.pendingIdeas()) {
      const idea = await this.local.getIdea(id);
      if (!idea) continue;
      const stored = await api.ideaPut(idea);
      await this.lock(`idea:${id}`, async () => {
        const now = await this.local.getIdea(id);
        // A newer local edit made meanwhile stays pending.
        if (now && now.updatedAt > idea.updatedAt) return;
        await this.local.storeIdea(stored, false);
        await this.local.setPendingIdeas((await this.local.pendingIdeas()).filter((x) => x !== id));
      });
    }
    const pending = new Set(await this.local.pendingIdeas());
    for (const remote of await api.ideasList()) {
      if (pending.has(remote.id)) continue;
      const mine = await this.local.getIdea(remote.id);
      if (mine && mine.updatedAt >= remote.updatedAt) continue;
      await this.local.storeIdea(remote, false);
      this.version++;
    }
  }

  /**
   * Bring this device's copy of the games up to date: the account list (with
   * the server's download progress), games stored since the last pull, and
   * game notes (later edit wins per game). Returns the accounts.
   */
  async syncGames(): Promise<ServerGameAccount[]> {
    const accounts = await api.gameAccounts();
    let changed = false;
    const known = new Set(accounts.map((a) => a.id));
    for (const old of await this.local.listAccounts()) {
      if (known.has(old.id)) continue;
      await this.local.deleteAccount(old.id); // removed on another device
      changed = true;
    }
    for (const a of accounts) {
      await this.local.putAccount(deviceCopy(a));
    }
    for (let after = await this.local.gamesCursor(); ;) {
      const page = await api.games(after);
      if (page.games.length) {
        await this.local.putGames(page.games.filter((g): g is GameRecord => !isTombstone(g)));
        await this.local.deleteGames(page.games.filter(isTombstone).map((g) => g.id));
        changed = true;
      }
      await this.local.setGamesCursor(page.next);
      after = page.next;
      if (!page.more) break;
    }
    // Game notes written here.
    for (const gameId of await this.local.pendingGameNotes()) {
      const sentAt = (await this.local.gameNoteTimes())[gameId] ?? new Date().toISOString();
      const notes = await this.local.getGameNotes(gameId);
      const kept = await api.putGameNotes({ gameId, notes, updatedAt: sentAt });
      await this.lock(`game-notes:${gameId}`, async () => {
        if ((await this.local.gameNoteTimes())[gameId] !== sentAt) return; // edited again meanwhile
        if (kept.updatedAt !== sentAt) await this.local.storeGameNotes(gameId, kept.notes, kept.updatedAt);
        await this.local.setPendingGameNotes((await this.local.pendingGameNotes()).filter((x) => x !== gameId));
      });
    }
    // ... and elsewhere.
    const pending = new Set(await this.local.pendingGameNotes());
    const times = await this.local.gameNoteTimes();
    for (const remote of await api.gameNotes()) {
      if (pending.has(remote.gameId) || (times[remote.gameId] ?? '') >= remote.updatedAt) continue;
      await this.local.storeGameNotes(remote.gameId, remote.notes, remote.updatedAt);
      changed = true;
    }
    if (changed) for (const fn of this.gameListeners) fn();
    return accounts;
  }

  private async adopt(course: Course, revision: number): Promise<void> {
    await this.local.putBase({ id: course.id, course, revision });
    await this.local.putCourse(course);
    this.watchers.get(course.id)?.replace(cloneCourse(course));
    this.version++;
  }
}

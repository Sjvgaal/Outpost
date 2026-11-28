import { LocalStorageAdapter } from './local';
import { SyncEngine } from './sync.svelte';
import type { Storage } from './storage';
import type { Course } from '../core/types';
import type { Card } from '../core/srs';
import type { Idea } from '../core/ideas';

export * from './storage';

const local = new LocalStorageAdapter();

/** Syncs courses with the backend when there is one (phase 3); local-only otherwise. */
export const sync = new SyncEngine(local);

/**
 * The app's Storage. Everything is stored on this device first; course
 * changes are also handed to the sync engine. Explorer cache, prefs, game
 * accounts and games stay on the device.
 */
class SyncingStorage implements Storage {
  listCourses = () => local.listCourses();
  getCourse = (id: string) => local.getCourse(id);
  markStudied = (id: string) => local.markStudied(id);
  getPrefs = () => local.getPrefs();
  setPrefs: Storage['setPrefs'] = (p) => local.setPrefs(p);
  getExplorerCache = (k: string) => local.getExplorerCache(k);
  putExplorerCache: Storage['putExplorerCache'] = (e) => local.putExplorerCache(e);
  listAccounts = () => local.listAccounts();
  putAccount: Storage['putAccount'] = (a) => local.putAccount(a);
  deleteAccount = (id: string) => local.deleteAccount(id);
  putGames: Storage['putGames'] = (g) => local.putGames(g);
  listGames: Storage['listGames'] = (c) => local.listGames(c);
  countGames = (id: string) => local.countGames(id);
  getCards = (courseId: string) => local.getCards(courseId);
  getGameNotes = (gameId: string) => local.getGameNotes(gameId);
  listIdeas = () => local.listIdeas();

  async putIdea(idea: Idea): Promise<void> {
    sync.beginChange();
    await sync.lock(`idea:${idea.id}`, () => local.putIdea(idea));
    sync.markIdeasDirty();
  }

  async deleteIdea(id: string): Promise<void> {
    sync.beginChange();
    await sync.lock(`idea:${id}`, () => local.deleteIdea(id));
    sync.markIdeasDirty();
  }

  setGameNote = (gameId: string, key: string, note: string) => local.setGameNote(gameId, key, note);

  async putCards(courseId: string, cards: Card[]): Promise<void> {
    await sync.lock(`training:${courseId}`, () => local.putCards(courseId, cards));
    sync.markTrainingDirty();
  }

  async putCourse(course: Course): Promise<void> {
    await sync.lock(course.id, () => local.putCourse(course));
    sync.markDirty(course.id);
  }

  async deleteCourse(id: string): Promise<void> {
    sync.beginChange();
    await sync.lock(id, () => local.deleteCourse(id));
    await local.deleteBase(id);
    await local.deleteTraining(id);
    await sync.markDeleted(id);
  }
}

export const storage: Storage = new SyncingStorage();

/**
 * Save the open course: the snapshot is taken inside the course's lock, so a
 * newer version merged in by the sync engine is never overwritten by an older
 * copy. `onWritten` runs inside the lock with what was written.
 */
export async function saveCourse(id: string, current: () => Course, onWritten: (c: Course) => void): Promise<void> {
  await sync.lock(id, async () => {
    const snapshot = structuredClone(current());
    await local.putCourse(snapshot);
    onWritten(snapshot);
  });
  sync.markDirty(id);
}

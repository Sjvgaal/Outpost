/** Client for the Outpost backend (phase 3). Only the storage layer and the sync engine use it. */
import type { Course } from '../core/types';
import type { SyncOp } from '../core/sync-ops';
import type { Card } from '../core/srs';
import type { Idea } from '../core/ideas';
import type { GameAccount, GameRecord } from '../core/games';

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ServerCourseEntry {
  id: string;
  revision: number;
  deleted: boolean;
  title?: string;
}

export interface User {
  id: number;
  username: string;
}

/** What /api/health says: an Outpost server, nothing (plain `npm run dev`), or no answer at all. */
export type Health =
  { kind: 'server'; signup: boolean; explorer: boolean } | { kind: 'none' } | { kind: 'unreachable' };

/** Download state of a game account on the server. */
export interface ServerProgress {
  running: boolean;
  queued?: boolean;
  fetched: number;
  message: string;
  error?: string;
}

export type ServerGameAccount = GameAccount & { status?: ServerProgress };

/** A game removed on the server (sent so devices that synced it drop it too). */
export interface GameTombstone {
  id: string;
  deleted: true;
}
export const isTombstone = (g: GameRecord | GameTombstone): g is GameTombstone => 'deleted' in g && g.deleted;

/** The account as this device keeps it: without the server's download state. */
export function deviceCopy(a: ServerGameAccount): GameAccount {
  const copy = { ...a };
  delete copy.status;
  return copy;
}

export interface ServerGameNotes {
  gameId: string;
  notes: Record<string, string>;
  updatedAt: string;
}

export interface ServerCourse {
  course: Course;
  revision: number;
}

async function call<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? headers : { 'Content-Type': 'application/json', ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) {
    const detail = ((await res.json().catch(() => ({}))) as { detail?: string }).detail;
    throw new ApiError(res.status, detail ?? `HTTP ${res.status}`);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

const enc = encodeURIComponent;

export const api = {
  async health(): Promise<Health> {
    let res: Response;
    try {
      res = await fetch('/api/health', { credentials: 'same-origin' });
    } catch {
      return { kind: 'unreachable' };
    }
    if (!res.ok) return { kind: 'none' };
    const body = (await res.json().catch(() => ({}))) as { app?: string; signup?: boolean; explorer?: boolean };
    return body.app === 'outpost'
      ? { kind: 'server', signup: !!body.signup, explorer: !!body.explorer }
      : { kind: 'none' };
  },
  me: () => call<User>('GET', '/api/me'),
  login: (username: string, password: string) => call<User>('POST', '/api/login', { username, password }),
  signup: (username: string, password: string) => call<User>('POST', '/api/signup', { username, password }),
  changePassword: (current: string, next: string) =>
    call<User>('POST', '/api/account/password', { current, new: next }),
  logout: () => call<void>('POST', '/api/logout'),
  list: () => call<ServerCourseEntry[]>('GET', '/api/courses'),
  get: (id: string) => call<ServerCourse>('GET', `/api/courses/${enc(id)}`),
  put: (course: Course, ts: number) => call<ServerCourse>('PUT', `/api/courses/${enc(course.id)}`, { course, ts }),
  patch: (id: string, ops: SyncOp[]) => call<ServerCourse>('PATCH', `/api/courses/${enc(id)}`, { ops }),
  remove: (id: string) => call<void>('DELETE', `/api/courses/${enc(id)}`),
  ideasList: () => call<Idea[]>('GET', '/api/ideas'),
  ideaPut: (idea: Idea) => call<Idea>('PUT', `/api/ideas/${enc(idea.id)}`, { idea }),
  trainingList: () => call<{ courseId: string; revision: number }[]>('GET', '/api/training'),
  trainingGet: (courseId: string) =>
    call<{ cards: Record<string, Card>; revision: number }>('GET', `/api/training/${enc(courseId)}`),
  trainingPatch: (courseId: string, cards: Card[]) =>
    call<{ cards: Record<string, Card>; revision: number }>('PATCH', `/api/training/${enc(courseId)}`, { cards }),
  gameAccounts: () => call<ServerGameAccount[]>('GET', '/api/game-accounts'),
  /** Add an account (the server starts downloading), or hand it a Lichess login token. */
  putGameAccount: (a: GameAccount) =>
    call<ServerGameAccount>('PUT', `/api/game-accounts/${enc(a.id)}`, {
      site: a.site,
      username: a.username,
      addedAt: a.addedAt,
      since: a.since ?? null,
      token: a.token ?? null,
      otb: a.site === 'pgn' ? !!a.otb : null,
      scout: a.scout ?? null,
    }),
  deleteGameAccount: (id: string) => call<void>('DELETE', `/api/game-accounts/${enc(id)}`),
  syncGameAccount: (id: string) => call<ServerGameAccount>('POST', `/api/game-accounts/${enc(id)}/sync`),
  cancelGameAccount: (id: string) => call<ServerGameAccount>('POST', `/api/game-accounts/${enc(id)}/cancel`),
  /** Games after a cursor; a removed game comes back as a tombstone. */
  games: (after: number) =>
    call<{ games: (GameRecord | GameTombstone)[]; next: number; more: boolean }>(
      'GET',
      `/api/games?after=${after}&limit=2000`,
    ),
  deleteGame: (id: string) => call<void>('DELETE', `/api/games/${enc(id)}`),
  uploadGames: (games: GameRecord[]) => call<{ added: number }>('POST', '/api/games', { games }),
  gameNotes: () => call<ServerGameNotes[]>('GET', '/api/game-notes'),
  putGameNotes: (e: ServerGameNotes) =>
    call<ServerGameNotes>('PUT', `/api/game-notes/${enc(e.gameId)}`, { notes: e.notes, updatedAt: e.updatedAt }),
};

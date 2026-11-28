/** Client for the chessrep backend (phase 3). Only the sync engine uses it. */
import type { Course } from '../core/types';
import type { SyncOp } from '../core/sync-ops';
import type { Card } from '../core/srs';
import type { Idea } from '../core/ideas';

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

export const api = {
  /** Undefined when no chessrep backend answers (local-only mode, e.g. `npm run dev`). */
  async health(): Promise<{ authMode: string; explorer: boolean } | undefined> {
    try {
      const res = await fetch('/api/health', { credentials: 'same-origin' });
      if (!res.ok) return undefined;
      const body = (await res.json()) as { app?: string; authMode: string; explorer: boolean };
      return body.app === 'chessrep' ? body : undefined;
    } catch {
      return undefined;
    }
  },
  me: () => call<{ authenticated: boolean }>('GET', '/api/me'),
  login: (password: string) => call<void>('POST', '/api/login', { password }),
  logout: () => call<void>('POST', '/api/logout'),
  list: () => call<ServerCourseEntry[]>('GET', '/api/courses'),
  get: (id: string) => call<ServerCourse>('GET', `/api/courses/${encodeURIComponent(id)}`),
  put: (course: Course, ts: number) =>
    call<ServerCourse>('PUT', `/api/courses/${encodeURIComponent(course.id)}`, { course, ts }),
  patch: (id: string, ops: SyncOp[]) => call<ServerCourse>('PATCH', `/api/courses/${encodeURIComponent(id)}`, { ops }),
  remove: (id: string) => call<void>('DELETE', `/api/courses/${encodeURIComponent(id)}`),
  ideasList: () => call<Idea[]>('GET', '/api/ideas'),
  ideaPut: (idea: Idea) => call<Idea>('PUT', `/api/ideas/${encodeURIComponent(idea.id)}`, { idea }),
  trainingList: () => call<{ courseId: string; revision: number }[]>('GET', '/api/training'),
  trainingGet: (courseId: string) =>
    call<{ cards: Record<string, Card>; revision: number }>('GET', `/api/training/${encodeURIComponent(courseId)}`),
  trainingPatch: (courseId: string, cards: Card[]) =>
    call<{ cards: Record<string, Card>; revision: number }>('PATCH', `/api/training/${encodeURIComponent(courseId)}`, {
      cards,
    }),
};

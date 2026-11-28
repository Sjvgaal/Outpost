/**
 * Opening-explorer client. Calls the proxy (/api/explorer: the Vite dev proxy
 * now, the backend in phase 3) and caches responses through the Storage
 * interface. Lichess database responses expire after 30 days; masters never.
 */
import { keyToFen, type PositionKey } from '../core/fen-key';
import { normalizeExplorer, type ExplorerData } from '../core/explorer';
import type { CourseSettings } from '../core/types';
import { storage } from '../storage';

const DAY = 86_400_000;

export type ExplorerStatus = 'ok' | 'no-token' | 'error' | 'rate-limited';

class ExplorerClient {
  /** Last problem, for a one-line hint in the UI. */
  status = $state<ExplorerStatus>('ok');
  private memory = new Map<string, ExplorerData>();
  private inflight = new Map<string, Promise<ExplorerData | undefined>>();

  private cacheKey(key: PositionKey, s: CourseSettings): string {
    return s.explorerDb === 'masters'
      ? `masters|${key}`
      : `lichess|${s.ratings.join(',')}|${s.speeds.join(',')}|${key}`;
  }

  /** Cached data only (synchronous), e.g. to sort rows instantly when going back. */
  peek(key: PositionKey, s: CourseSettings): ExplorerData | undefined {
    return this.memory.get(this.cacheKey(key, s));
  }

  get(key: PositionKey, s: CourseSettings): Promise<ExplorerData | undefined> {
    const ck = this.cacheKey(key, s);
    const hit = this.memory.get(ck);
    if (hit) return Promise.resolve(hit);
    let p = this.inflight.get(ck);
    if (!p) {
      p = this.load(ck, key, s).finally(() => this.inflight.delete(ck));
      this.inflight.set(ck, p);
    }
    return p;
  }

  private async load(ck: string, key: PositionKey, s: CourseSettings): Promise<ExplorerData | undefined> {
    const ttl = s.explorerDb === 'masters' ? Infinity : 30 * DAY;
    const cached = await storage.getExplorerCache(ck).catch(() => undefined);
    if (cached && Date.now() - new Date(cached.fetchedAt).getTime() < ttl) {
      const data = normalizeExplorer(key, s.explorerDb, cached.data);
      this.memory.set(ck, data);
      return data;
    }
    // A throwaway local for the request URL, not reactive state.
    // eslint-disable-next-line svelte/prefer-svelte-reactivity
    const params = new URLSearchParams({ db: s.explorerDb, fen: keyToFen(key) });
    if (s.explorerDb === 'lichess') {
      params.set('ratings', s.ratings.join(','));
      params.set('speeds', s.speeds.join(','));
    }
    try {
      const res = await fetch(`/api/explorer?${params}`);
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        this.status = body.error === 'no-token' ? 'no-token' : res.status === 429 ? 'rate-limited' : 'error';
        return undefined;
      }
      const raw: unknown = await res.json();
      this.status = 'ok';
      void storage.putExplorerCache({ key: ck, fetchedAt: new Date().toISOString(), data: raw });
      const data = normalizeExplorer(key, s.explorerDb, raw);
      this.memory.set(ck, data);
      return data;
    } catch {
      this.status = 'error';
      return undefined;
    }
  }
}

export const explorer = new ExplorerClient();

/**
 * Download your games. With a server, the server downloads them for you
 * (backend/app/downloader.py, the same rules) and this only asks it to start
 * or stop and follows its progress, pulling new games onto the device.
 *
 * Without a server the browser downloads: Lichess streams NDJSON oldest-first
 * from the last synced game, so an interrupted sync resumes. Chess.com serves
 * monthly archives; finished months are fetched once, the current month every
 * time. One request at a time; on HTTP 429 wait a full minute (API etiquette).
 */
import { fromChesscom, fromLichess, type GameAccount, type GameRecord } from '../core/games';
import { storage, sync as server } from '../storage';
import type { ServerGameAccount } from '../storage/server';
import { api } from '../storage/server';
import { myGames } from './my-games.svelte';

export interface SyncProgress {
  running: boolean;
  fetched: number;
  message: string;
  error?: string;
}

const BATCH = 200;
const POLL = 2000;
const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(t);
      reject(new DOMException('Aborted', 'AbortError'));
    });
  });

class GameSync {
  progress = $state<Record<string, SyncProgress>>({});
  private controllers = new Map<string, AbortController>();
  private polling = false;

  isRunning(id: string): boolean {
    return !!this.progress[id]?.running;
  }

  cancel(id: string): void {
    if (server.serverMode) {
      void api
        .cancelGameAccount(id)
        .then(() => this.refresh())
        .catch(() => undefined);
      return;
    }
    this.controllers.get(id)?.abort();
  }

  /** Server mode: fetch the accounts' download state and new games; keep following while any download runs. */
  async refresh(): Promise<void> {
    if (!server.serverMode) return;
    try {
      this.show(await server.syncGames());
    } catch {
      return; // offline: the device copy stays as it is
    }
    if (Object.values(this.progress).some((p) => p.running)) void this.follow();
  }

  private show(accounts: ServerGameAccount[]): void {
    const next: Record<string, SyncProgress> = {};
    for (const a of accounts) {
      const s = a.status;
      if (s)
        next[a.id] = {
          running: s.running,
          fetched: s.fetched,
          message: s.message,
          ...(s.error ? { error: s.error } : {}),
        };
      else if (a.lastError) next[a.id] = { running: false, fetched: 0, message: 'Failed', error: a.lastError };
    }
    this.progress = next;
  }

  private async follow(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      while (Object.values(this.progress).some((p) => p.running)) {
        await new Promise((r) => setTimeout(r, POLL));
        this.show(await server.syncGames());
      }
    } catch {
      // offline: stop following; the next refresh picks it up again
    } finally {
      this.polling = false;
      myGames.invalidate();
    }
  }

  async sync(account: GameAccount): Promise<void> {
    if (account.site === 'pgn') return;
    if (server.serverMode) {
      await api.syncGameAccount(account.id);
      await this.refresh();
      return;
    }
    if (this.isRunning(account.id)) return;
    const ctrl = new AbortController();
    this.controllers.set(account.id, ctrl);
    this.set(account.id, { running: true, fetched: 0, message: 'Starting…' });
    const acc = { ...account };
    try {
      if (acc.site === 'lichess') await this.syncLichess(acc, ctrl.signal);
      else await this.syncChesscom(acc, ctrl.signal);
      acc.lastSyncAt = new Date().toISOString();
      acc.gameCount = await storage.countGames(acc.id);
      await storage.putAccount(acc);
      this.set(acc.id, { running: false, fetched: this.progress[acc.id]!.fetched, message: 'Up to date' });
    } catch (e) {
      const aborted = (e as Error).name === 'AbortError';
      acc.gameCount = await storage.countGames(acc.id);
      await storage.putAccount(acc);
      this.set(acc.id, {
        running: false,
        fetched: this.progress[acc.id]?.fetched ?? 0,
        message: aborted ? 'Stopped' : 'Failed',
        ...(aborted ? {} : { error: (e as Error).message }),
      });
    } finally {
      this.controllers.delete(acc.id);
      myGames.invalidate();
    }
  }

  private set(id: string, p: SyncProgress) {
    this.progress = { ...this.progress, [id]: p };
  }

  private bump(id: string, n: number, message: string) {
    const cur = this.progress[id]!;
    this.set(id, { ...cur, fetched: cur.fetched + n, message });
  }

  private async fetchWithBackoff(url: string, init: RequestInit, id: string, signal: AbortSignal): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(url, { ...init, signal });
      if (res.status !== 429 || attempt >= 3) return res;
      this.bump(id, 0, 'Asked to slow down; waiting a minute…');
      await sleep(60_000, signal);
    }
  }

  // ------------------------------------------------------------ Lichess

  private async syncLichess(acc: GameAccount, signal: AbortSignal): Promise<void> {
    const params = new URLSearchParams({
      moves: 'true',
      pgnInJson: 'false',
      opening: 'false',
      clocks: 'false',
      evals: 'false',
      sort: 'dateAsc',
      perfType: 'ultraBullet,bullet,blitz,rapid,classical,correspondence',
    });
    if (acc.lichessSince) params.set('since', String(acc.lichessSince + 1));
    else if (acc.since) params.set('since', String(acc.since));
    const headers: Record<string, string> = { Accept: 'application/x-ndjson' };
    if (acc.token) headers.Authorization = `Bearer ${acc.token}`;
    const url = `https://lichess.org/api/games/user/${encodeURIComponent(acc.username)}?${params}`;
    let res = await this.fetchWithBackoff(url, { headers }, acc.id, signal);
    if (res.status === 401 && acc.token) {
      // Expired or revoked login: carry on anonymously (slower).
      delete acc.token;
      delete headers.Authorization;
      res = await this.fetchWithBackoff(url, { headers }, acc.id, signal);
    }
    if (res.status === 404) throw new Error(`Lichess user “${acc.username}” not found`);
    if (!res.ok || !res.body) throw new Error(`Lichess answered ${res.status}`);

    const rate = acc.token ? 'logged in' : 'not logged in: slower';
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = '';
    let batch: GameRecord[] = [];
    let newest = acc.lichessSince ?? 0;
    const flush = async () => {
      if (!batch.length) return;
      await storage.putGames(batch);
      acc.lichessSince = newest;
      await storage.putAccount(acc);
      this.bump(acc.id, batch.length, `Downloading from Lichess (${rate})…`);
      batch = [];
    };
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += value;
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        const json = JSON.parse(line) as { createdAt?: number };
        newest = Math.max(newest, json.createdAt ?? 0);
        const g = fromLichess(json, acc);
        if (g) batch.push(g);
        if (batch.length >= BATCH) await flush();
      }
    }
    await flush();
    acc.lichessSince = newest || acc.lichessSince;
  }

  // ------------------------------------------------------------ Chess.com

  private async syncChesscom(acc: GameAccount, signal: AbortSignal): Promise<void> {
    const user = encodeURIComponent(acc.username.toLowerCase());
    const res = await this.fetchWithBackoff(
      `https://api.chess.com/pub/player/${user}/games/archives`,
      {},
      acc.id,
      signal,
    );
    if (res.status === 404) throw new Error(`Chess.com user “${acc.username}” not found`);
    if (!res.ok) throw new Error(`Chess.com answered ${res.status}`);
    const { archives = [] } = (await res.json()) as { archives?: string[] };
    const done = new Set(acc.chesscomDone ?? []);
    const now = new Date();
    const thisMonth = `${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
    const fromMonth = acc.since
      ? `${new Date(acc.since).getUTCFullYear()}/${String(new Date(acc.since).getUTCMonth() + 1).padStart(2, '0')}`
      : '';
    const todo = archives.filter((u) => !done.has(u) && (u.split('/games/')[1] ?? '') >= fromMonth);
    let i = 0;
    const failed: string[] = [];
    for (const url of todo) {
      i++;
      const month = url.split('/games/')[1] ?? '';
      this.bump(acc.id, 0, `Downloading Chess.com ${month} (${i}/${todo.length})…`);
      const r = await this.fetchWithBackoff(url, {}, acc.id, signal);
      if (!r.ok) {
        // Chess.com sometimes cannot serve one month (an error on their side): skip it, retry next sync.
        failed.push(month);
        continue;
      }
      const { games = [] } = (await r.json()) as { games?: unknown[] };
      const sinceIso = acc.since ? new Date(acc.since).toISOString() : '';
      const recs = games.map((g) => fromChesscom(g, acc)).filter((g): g is GameRecord => !!g && g.playedAt >= sinceIso);
      if (recs.length) await storage.putGames(recs);
      if (month < thisMonth) done.add(url);
      acc.chesscomDone = [...done];
      await storage.putAccount(acc);
      this.bump(acc.id, recs.length, `Downloading Chess.com ${month} (${i}/${todo.length})…`);
    }
    if (failed.length) throw new Error(`Chess.com could not send ${failed.join(', ')}; trying again next sync`);
  }
}

export const gameSync = new GameSync();

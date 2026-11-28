/**
 * Dev-server proxy for the Lichess opening explorer (SPEC §5.1). The token is
 * read from frontend/.env.local (LICHESS_TOKEN) and never reaches the browser.
 * Lichess etiquette: one request at a time, a full minute's pause after a 429,
 * cached responses (masters: forever, lichess: 30 days) and request dedup.
 * The phase 3 backend serves the same route.
 */
import type { Plugin } from 'vite';

const UPSTREAM = 'https://explorer.lichess.ovh';
const DAY = 86_400_000;

interface CacheEntry {
  at: number;
  status: number;
  body: string;
}

export function explorerProxy(token: string | undefined): Plugin {
  const cache = new Map<string, CacheEntry>();
  const inflight = new Map<string, Promise<CacheEntry>>();
  let queue: Promise<unknown> = Promise.resolve();
  let pausedUntil = 0;

  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  async function fetchUpstream(url: string): Promise<CacheEntry> {
    for (let attempt = 0; attempt < 2; attempt++) {
      const wait = pausedUntil - Date.now();
      if (wait > 0) await sleep(wait);
      const res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } });
      if (res.status === 429) {
        pausedUntil = Date.now() + 60_000;
        continue;
      }
      return { at: Date.now(), status: res.status, body: await res.text() };
    }
    return { at: Date.now(), status: 429, body: JSON.stringify({ error: 'rate-limited' }) };
  }

  function get(url: string, ttl: number): Promise<CacheEntry> {
    const hit = cache.get(url);
    if (hit && Date.now() - hit.at < ttl) return Promise.resolve(hit);
    const running = inflight.get(url);
    if (running) return running;
    // Serial: chain onto the queue so only one upstream request runs at a time.
    const p = queue.then(() => fetchUpstream(url));
    queue = p.catch(() => undefined);
    inflight.set(url, p);
    return p
      .then((entry) => {
        if (entry.status === 200) cache.set(url, entry);
        return entry;
      })
      .finally(() => inflight.delete(url));
  }

  return {
    name: 'chessrep-explorer-proxy',
    configureServer(server) {
      server.middlewares.use('/api/explorer', (req, res) => {
        const q = new URL(req.url ?? '', 'http://x').searchParams;
        const send = (status: number, body: string) => {
          res.statusCode = status;
          res.setHeader('Content-Type', 'application/json');
          res.end(body);
        };
        if (!token) return send(503, JSON.stringify({ error: 'no-token' }));
        const db = q.get('db') === 'masters' ? 'masters' : 'lichess';
        const fen = q.get('fen');
        if (!fen) return send(400, JSON.stringify({ error: 'fen required' }));
        const params = new URLSearchParams({ fen, moves: '15', topGames: '0' });
        if (db === 'lichess') {
          params.set('variant', 'standard');
          params.set('recentGames', '0');
          params.set('ratings', q.get('ratings') ?? '1800,2000,2200');
          params.set('speeds', q.get('speeds') ?? 'rapid,classical');
        }
        const ttl = db === 'masters' ? Infinity : 30 * DAY;
        get(`${UPSTREAM}/${db}?${params}`, ttl).then(
          (e) => send(e.status, e.body),
          (err: Error) => send(502, JSON.stringify({ error: err.message })),
        );
      });
    },
  };
}

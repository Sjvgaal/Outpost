/**
 * The one Stockfish instance (SPEC §5.2), shared by three clients: row
 * analysis, Analyse mode and the Play opponent. Play has priority: a play
 * request pauses any running analysis and resumes it afterwards.
 *
 * Analysis tries Lichess cloud eval first; local Stockfish only runs when the
 * position is not in the cloud. Play never uses the cloud.
 */
import { cloudLines, parseBestMove, parseInfo, strengthOptions, type CloudEval, type EngineLine } from './uci';

export type EngineClient = 'row' | 'analyse' | 'play';

export interface Analysis {
  fen: string;
  lines: EngineLine[];
  depth: number;
  source: 'cloud' | 'local';
  done: boolean;
  nps?: number;
}

export interface AnalyseOptions {
  multiPv?: number;
  depth?: number;
  /** Try Lichess cloud eval first (default true). */
  cloud?: boolean;
}

export interface PlayOptions {
  elo: number;
  movetimeMs: number;
}

interface AnalyseJob {
  kind: 'analyse';
  id: number;
  client: EngineClient;
  fen: string;
  turn: 'white' | 'black';
  multiPv: number;
  depth: number;
  lines: EngineLine[];
  nps?: number;
  onUpdate: (a: Analysis) => void;
}

interface PlayJob {
  kind: 'play';
  id: number;
  fen: string;
  opts: PlayOptions;
  resolve: (uci: string | null) => void;
}

type Job = AnalyseJob | PlayJob;

export interface AnalysisHandle {
  stop(): void;
}

const DEFAULT_DEPTH = 20;

class EngineManager {
  status = $state<'idle' | 'loading' | 'ready' | 'error'>('idle');
  /** Which build is running, for display. */
  flavor = $state('');
  /** The client whose analysis currently owns the engine. */
  owner = $state<EngineClient | undefined>();

  private worker: Worker | undefined;
  private booting: Promise<void> | undefined;
  private listeners = new Set<(line: string) => void>();
  private active: Job | undefined;
  private pending: Job | undefined;
  private paused: AnalyseJob | undefined;
  private stopping = false;
  private options = new Map<string, string>();
  private nextId = 1;
  private cloudCache = new Map<string, CloudEval | null>();
  private cloudPausedUntil = 0;

  // ---------------------------------------------------------------- public

  analyse(client: EngineClient, fen: string, opts: AnalyseOptions, onUpdate: (a: Analysis) => void): AnalysisHandle {
    const multiPv = opts.multiPv ?? 3;
    const depth = opts.depth ?? DEFAULT_DEPTH;
    let cancelled = false;
    let jobId: number | undefined;
    const handle = {
      stop: () => {
        cancelled = true;
        if (jobId !== undefined) this.cancel(jobId);
      },
    };
    void (async () => {
      if (opts.cloud !== false) {
        const cloud = await this.cloudEval(fen, multiPv);
        if (cancelled) return;
        if (cloud && cloud.pvs.length >= Math.min(multiPv, 1)) {
          onUpdate({ fen, lines: cloudLines(cloud), depth: cloud.depth, source: 'cloud', done: true });
          return;
        }
      }
      try {
        await this.boot();
      } catch {
        return; // status is 'error'; the UI says so
      }
      if (cancelled) return;
      const turn = fen.split(' ')[1] === 'b' ? 'black' : 'white';
      const job: AnalyseJob = {
        kind: 'analyse',
        id: this.nextId++,
        client,
        fen,
        turn,
        multiPv,
        depth,
        lines: [],
        onUpdate,
      };
      jobId = job.id;
      this.submit(job);
    })();
    return handle;
  }

  /** One local evaluation (no cloud), resolved when the search reaches `depth`. */
  evaluate(fen: string, depth = 12): Promise<EngineLine | undefined> {
    return new Promise((resolve) => {
      this.analyse('play', fen, { multiPv: 1, depth, cloud: false }, (a) => {
        if (a.done) resolve(a.lines[0]);
      });
      // Engine unavailable: do not hang the caller.
      void this.boot().catch(() => resolve(undefined));
    });
  }

  /** The engine's move for the Play opponent. Pauses analysis while it thinks. Null if the engine is unavailable. */
  async bestMove(fen: string, opts: PlayOptions): Promise<string | null> {
    try {
      await this.boot();
    } catch {
      return null;
    }
    return new Promise((resolve) => this.submit({ kind: 'play', id: this.nextId++, fen, opts, resolve }));
  }

  // ---------------------------------------------------------------- worker

  private boot(): Promise<void> {
    if (this.booting) return this.booting;
    this.status = 'loading';
    const threadedOk =
      typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated && typeof SharedArrayBuffer !== 'undefined';
    // Prefer the multi-threaded build; if it does not come up, fall back to single-threaded.
    this.booting = (threadedOk ? this.start(true).catch(() => this.start(false)) : this.start(false)).then(
      () => {
        this.status = 'ready';
      },
      (e: unknown) => {
        this.status = 'error';
        this.booting = undefined; // allow a retry later
        throw e;
      },
    );
    return this.booting;
  }

  /** Start one Stockfish build and complete the UCI handshake. */
  private start(threaded: boolean): Promise<void> {
    this.worker?.terminate();
    this.options.clear();
    const file = threaded ? 'stockfish-19-lite.js' : 'stockfish-19-lite-single.js';
    this.flavor = threaded ? 'Stockfish 19 lite (threads)' : 'Stockfish 19 lite';
    return new Promise<void>((resolve, reject) => {
      let worker: Worker;
      try {
        worker = new Worker(`/stockfish/${file}`);
      } catch (e) {
        reject(e as Error);
        return;
      }
      this.worker = worker;
      let settled = false;
      const timers: ReturnType<typeof setTimeout>[] = [];
      const done = (err?: Error) => {
        if (settled) return;
        settled = true;
        timers.forEach((t) => clearTimeout(t));
        clearInterval(poll);
        if (err) {
          worker.terminate();
          if (this.worker === worker) this.worker = undefined;
          reject(err);
        } else resolve();
      };
      worker.onmessage = (ev: MessageEvent<string>) => this.onLine(String(ev.data));
      worker.onerror = () => done(new Error(`${file} failed to load`));
      timers.push(setTimeout(() => done(new Error(`${file} did not start in time`)), 12_000));

      // Stockfish.js can drop commands sent before its WASM is ready, so repeat
      // the handshake until it answers (repeating "uci"/"isready" is harmless).
      let stage: 'uci' | 'ready' = 'uci';
      const poll = setInterval(() => this.send(stage === 'uci' ? 'uci' : 'isready'), 500);
      const listener = (line: string) => {
        if (stage === 'uci' && line.startsWith('uciok')) {
          stage = 'ready';
          if (threaded) {
            const threads = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1));
            this.setOption('Threads', String(threads));
          }
          this.setOption('Hash', '32');
          this.send('isready');
        } else if (stage === 'ready' && line.startsWith('readyok')) {
          this.listeners.delete(listener);
          done();
        }
      };
      this.listeners.add(listener);
      this.send('uci');
    });
  }

  private send(cmd: string): void {
    this.worker?.postMessage(cmd);
  }

  private setOption(name: string, value: string): void {
    if (this.options.get(name) === value) return;
    this.options.set(name, value);
    this.send(`setoption name ${name} value ${value}`);
  }

  private onLine(line: string): void {
    for (const l of [...this.listeners]) l(line);
    const best = parseBestMove(line);
    if (best !== undefined) return this.onBestMove(best);
    const job = this.active;
    if (!job || job.kind !== 'analyse' || this.stopping) return;
    const info = parseInfo(line, job.turn);
    if (!info || info.bound) return;
    job.lines[info.multipv - 1] = info;
    if (info.nps) job.nps = info.nps;
    // Report once the top line has this depth, so all lines are comparable.
    if (info.multipv === 1 || job.lines.length >= job.multiPv) this.emit(job, false);
  }

  private emit(job: AnalyseJob, done: boolean): void {
    const lines = job.lines.filter(Boolean);
    if (!lines.length) return;
    const a: Analysis = { fen: job.fen, lines, depth: lines[0]!.depth, source: 'local', done };
    if (job.nps) a.nps = job.nps;
    job.onUpdate(a);
  }

  // ---------------------------------------------------------------- jobs

  private submit(job: Job): void {
    if (job.kind === 'analyse' && this.active?.kind === 'play') {
      this.paused = job; // resumes after the engine's move
      return;
    }
    if (job.kind === 'play' && this.active?.kind === 'analyse') this.paused = this.active;
    if (this.active) {
      this.pending = job;
      if (!this.stopping) {
        this.stopping = true;
        this.send('stop');
      }
      return;
    }
    this.run(job);
  }

  private run(job: Job): void {
    this.active = job;
    this.stopping = false;
    if (job.kind === 'analyse') {
      this.owner = job.client;
      job.lines = [];
      this.setOption('UCI_LimitStrength', 'false');
      this.setOption('Skill Level', '20');
      this.setOption('MultiPV', String(job.multiPv));
      this.send(`position fen ${job.fen}`);
      this.send(`go depth ${job.depth}`);
    } else {
      this.owner = 'play';
      this.setOption('MultiPV', '1');
      for (const [k, v] of strengthOptions(job.opts.elo)) this.setOption(k, v);
      this.send(`position fen ${job.fen}`);
      this.send(`go movetime ${Math.max(50, Math.round(job.opts.movetimeMs))}`);
    }
  }

  private onBestMove(uci: string | null): void {
    const finished = this.active;
    this.active = undefined;
    const wasStopped = this.stopping;
    this.stopping = false;
    if (finished?.kind === 'play') finished.resolve(uci);
    if (finished?.kind === 'analyse' && !wasStopped) this.emit(finished, true);
    let next = this.pending;
    this.pending = undefined;
    if (!next && finished?.kind === 'play' && this.paused) {
      next = this.paused;
      this.paused = undefined;
    }
    if (next) this.run(next);
    else this.owner = undefined;
  }

  private cancel(id: number): void {
    if (this.pending?.id === id) this.pending = undefined;
    if (this.paused?.id === id) this.paused = undefined;
    if (this.active?.id === id && !this.stopping) {
      this.stopping = true;
      this.send('stop');
    }
  }

  // ---------------------------------------------------------------- cloud

  private async cloudEval(fen: string, multiPv: number): Promise<CloudEval | null> {
    const key = `${fen.split(' ').slice(0, 4).join(' ')}|${multiPv}`;
    if (this.cloudCache.has(key)) return this.cloudCache.get(key)!;
    if (Date.now() < this.cloudPausedUntil) return null;
    try {
      const res = await fetch(`https://lichess.org/api/cloud-eval?fen=${encodeURIComponent(fen)}&multiPv=${multiPv}`);
      if (res.status === 429) {
        this.cloudPausedUntil = Date.now() + 60_000;
        return null;
      }
      const data = res.ok ? ((await res.json()) as CloudEval) : null;
      this.cloudCache.set(key, data);
      return data;
    } catch {
      return null;
    }
  }
}

export const engine = new EngineManager();

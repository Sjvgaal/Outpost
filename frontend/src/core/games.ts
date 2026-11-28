/**
 * Your own games (SPEC §3.5): import from Lichess and Chess.com, and compare
 * them with a course. Pure: fetching lives in src/games.
 */
import { parsePgn } from 'chessops/pgn';
import { parseSan } from 'chessops/san';
import { INITIAL_FEN, makeFen } from 'chessops/fen';
import { positionKey, type PositionKey } from './fen-key';
import { playLegal, startPosition } from './moves';
import { edgesFrom, reachableKeys, rootKey } from './course';
import type { Course, Side } from './types';

export type Site = 'lichess' | 'chesscom';
export type Speed = 'ultraBullet' | 'bullet' | 'blitz' | 'rapid' | 'classical' | 'correspondence';
export const SPEEDS: Speed[] = ['ultraBullet', 'bullet', 'blitz', 'rapid', 'classical', 'correspondence'];

export interface GameAccount {
  id: string;
  site: Site;
  username: string;
  /** Lichess OAuth token (no scopes): faster downloads. Never leaves this device. */
  token?: string;
  addedAt: string;
  lastSyncAt?: string;
  /** Lichess: createdAt (ms) of the newest downloaded game. */
  lichessSince?: number;
  /** Chess.com: monthly archives already downloaded completely. */
  chesscomDone?: string[];
  gameCount: number;
}

export interface Player {
  name: string;
  rating?: number;
}

export interface GameRecord {
  /** `${site}:${id}` */
  id: string;
  site: Site;
  accountId: string;
  url: string;
  playedAt: string;
  speed: Speed;
  rated: boolean;
  white: Player;
  black: Player;
  myColor: Side;
  result: '1-0' | '0-1' | '1/2-1/2';
  /** SAN moves, space separated. */
  moves: string;
}

// ---------------------------------------------------------------- import

interface LichessJson {
  id?: string;
  rated?: boolean;
  variant?: string;
  speed?: string;
  createdAt?: number;
  status?: string;
  initialFen?: string;
  players?: Record<'white' | 'black', { user?: { name?: string; id?: string }; rating?: number; aiLevel?: number }>;
  winner?: 'white' | 'black';
  moves?: string;
}

const LICHESS_UNFINISHED = new Set(['created', 'started', 'aborted', 'noStart', 'unknownFinish']);

/** A Lichess NDJSON game, or undefined for variants, custom starts and unfinished games. */
export function fromLichess(raw: unknown, account: GameAccount): GameRecord | undefined {
  const g = raw as LichessJson;
  if (!g.id || !g.players || !g.moves) return undefined;
  if (g.variant !== 'standard' || g.initialFen) return undefined;
  if (!g.status || LICHESS_UNFINISHED.has(g.status)) return undefined;
  const name = (p: { user?: { name?: string }; aiLevel?: number }) =>
    p.user?.name ?? (p.aiLevel ? `Stockfish level ${p.aiLevel}` : 'Anonymous');
  const me = account.username.toLowerCase();
  const myColor =
    g.players.white.user?.id === me || g.players.white.user?.name?.toLowerCase() === me ? 'white' : 'black';
  const speed = (SPEEDS as string[]).includes(g.speed ?? '') ? (g.speed as Speed) : 'blitz';
  return {
    id: `lichess:${g.id}`,
    site: 'lichess',
    accountId: account.id,
    url: `https://lichess.org/${g.id}${myColor === 'black' ? '/black' : ''}`,
    playedAt: new Date(g.createdAt ?? 0).toISOString(),
    speed,
    rated: !!g.rated,
    white: { name: name(g.players.white), ...(g.players.white.rating ? { rating: g.players.white.rating } : {}) },
    black: { name: name(g.players.black), ...(g.players.black.rating ? { rating: g.players.black.rating } : {}) },
    myColor,
    result: g.winner === 'white' ? '1-0' : g.winner === 'black' ? '0-1' : '1/2-1/2',
    moves: g.moves.trim(),
  };
}

interface ChesscomJson {
  url?: string;
  uuid?: string;
  pgn?: string;
  end_time?: number;
  rated?: boolean;
  time_class?: string;
  rules?: string;
  initial_setup?: string;
  white?: { username?: string; rating?: number; result?: string };
  black?: { username?: string; rating?: number; result?: string };
}

const CHESSCOM_DRAWS = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient']);

/** A Chess.com archive game, or undefined for variants and custom starts. */
export function fromChesscom(raw: unknown, account: GameAccount): GameRecord | undefined {
  const g = raw as ChesscomJson;
  if (!g.pgn || !g.white?.username || !g.black?.username) return undefined;
  if (g.rules && g.rules !== 'chess') return undefined;
  if (g.initial_setup && g.initial_setup.split(' ')[0] !== INITIAL_FEN.split(' ')[0]) return undefined;
  let result: GameRecord['result'];
  if (g.white.result === 'win') result = '1-0';
  else if (g.black.result === 'win') result = '0-1';
  else if (CHESSCOM_DRAWS.has(g.white.result ?? '')) result = '1/2-1/2';
  else return undefined;
  const game = parsePgn(g.pgn)[0];
  if (!game) return undefined;
  const sans = [...game.moves.mainline()].map((d) => d.san);
  const me = account.username.toLowerCase();
  const myColor: Side = g.white.username.toLowerCase() === me ? 'white' : 'black';
  const speedMap: Record<string, Speed> = { bullet: 'bullet', blitz: 'blitz', rapid: 'rapid', daily: 'correspondence' };
  return {
    id: `chesscom:${g.uuid ?? g.url}`,
    site: 'chesscom',
    accountId: account.id,
    url: g.url ?? '',
    playedAt: new Date((g.end_time ?? 0) * 1000).toISOString(),
    speed: speedMap[g.time_class ?? ''] ?? 'blitz',
    rated: g.rated !== false,
    white: { name: g.white.username, ...(g.white.rating ? { rating: g.white.rating } : {}) },
    black: { name: g.black.username, ...(g.black.rating ? { rating: g.black.rating } : {}) },
    myColor,
    result,
    moves: sans.join(' '),
  };
}

// ---------------------------------------------------------------- repertoire check

export type Outcome = 'win' | 'draw' | 'loss';

export function outcomeOf(g: Pick<GameRecord, 'result' | 'myColor'>): Outcome {
  if (g.result === '1/2-1/2') return 'draw';
  return (g.result === '1-0') === (g.myColor === 'white') ? 'win' : 'loss';
}

export interface Tally {
  games: number;
  win: number;
  draw: number;
  loss: number;
}

export const emptyTally = (): Tally => ({ games: 0, win: 0, draw: 0, loss: 0 });

export function addTo(t: Tally, o: Outcome): void {
  t.games++;
  t[o]++;
}

/** Score in %, draws counting half. */
export function scorePct(t: Tally): number {
  return t.games ? Math.round(((t.win + t.draw / 2) / t.games) * 100) : 0;
}

export interface Departure {
  /** Index into the game's moves of the move that left the book. */
  ply: number;
  san: string;
  uci: string;
  by: 'me' | 'opponent';
  /** The last book position. */
  fromKey: PositionKey;
  toKey: PositionKey;
  /** Book moves at fromKey (SAN), main first. */
  expected: string[];
}

export interface GameCheck {
  game: GameRecord;
  outcome: Outcome;
  /** The game reached the course root. */
  inCourse: boolean;
  /** Plies the game spent in the book after reaching the root. */
  bookPlies: number;
  /** Index into the moves at which the game reached the course root. */
  rootPly?: number;
  /** Where the game left the book. */
  left?: Departure;
  /** The game reached a book position the course has no moves for (the repertoire ends there). */
  endOfBook?: { ply: number; key: PositionKey };
}

export interface MoveTally extends Tally {
  san: string;
  to: PositionKey;
}

export interface PositionTally extends Tally {
  /** Moves played from this position in your games (book or not). */
  moves: Map<string, MoveTally>;
}

export interface CourseGames {
  checks: GameCheck[];
  /** Your results per book position reached in these games. */
  positions: Map<PositionKey, PositionTally>;
  total: Tally;
}

/** How far into a game the course root may be reached (by transposition too). */
const MAX_ENTRY_PLY = 24;

/**
 * Walk your games (as the course side) through the course: where each one left
 * the book and who left it, and your results per position and move.
 */
export function analyseGames(course: Course, games: readonly GameRecord[], book = reachableKeys(course)): CourseGames {
  const root = rootKey(course);
  const positions = new Map<PositionKey, PositionTally>();
  const total = emptyTally();
  const checks: GameCheck[] = [];
  const tallyAt = (key: PositionKey) => {
    let t = positions.get(key);
    if (!t) positions.set(key, (t = { ...emptyTally(), moves: new Map() }));
    return t;
  };

  for (const game of games) {
    if (game.myColor !== course.side) continue;
    const outcome = outcomeOf(game);
    const check: GameCheck = { game, outcome, inCourse: false, bookPlies: 0 };
    checks.push(check);
    const sans = game.moves ? game.moves.split(' ') : [];
    let pos = startPosition();
    let key = positionKey(pos);
    for (let i = 0; i <= sans.length; i++) {
      if (!check.inCourse) {
        if (key === root) {
          check.inCourse = true;
          check.rootPly = i;
          addTo(total, outcome);
        } else if (i >= MAX_ENTRY_PLY) break;
      }
      if (check.inCourse) {
        const here = tallyAt(key);
        addTo(here, outcome);
        if (i === sans.length) break; // game over while in book
        const edges = edgesFrom(course, key);
        const move = parseSan(pos, sans[i]!);
        if (!move) break;
        const { pos: next, played } = playLegal(pos, move);
        let mt = here.moves.get(played.uci);
        if (!mt) here.moves.set(played.uci, (mt = { ...emptyTally(), san: played.san, to: played.to }));
        addTo(mt, outcome);
        if (book.has(played.to)) {
          check.bookPlies++;
          pos = next;
          key = played.to;
          continue;
        }
        if (edges.length === 0) {
          check.endOfBook = { ply: i, key };
        } else {
          check.left = {
            ply: i,
            san: played.san,
            uci: played.uci,
            by: pos.turn === game.myColor ? 'me' : 'opponent',
            fromKey: key,
            toKey: played.to,
            expected: [...edges].sort((a, b) => Number(b.main) - Number(a.main)).map((e) => e.san),
          };
        }
        break;
      }
      if (i === sans.length) break;
      const move = parseSan(pos, sans[i]!);
      if (!move) break;
      const r = playLegal(pos, move);
      pos = r.pos;
      key = r.played.to;
    }
  }
  return { checks, positions, total };
}

export interface DepartureGroup extends Tally {
  by: 'me' | 'opponent';
  fromKey: PositionKey;
  /** Index into a representative game's moves (for move numbers). */
  ply: number;
  san: string;
  uci: string;
  expected: string[];
  /** Date of the most recent game in the group. */
  latest: string;
}

/** Departures grouped by position and move, most frequent first. */
export function groupDepartures(checks: readonly GameCheck[]): DepartureGroup[] {
  const groups = new Map<string, DepartureGroup>();
  for (const c of checks) {
    if (!c.left) continue;
    const k = `${c.left.by}|${c.left.fromKey}|${c.left.uci}`;
    let g = groups.get(k);
    if (!g) {
      g = {
        ...emptyTally(),
        by: c.left.by,
        fromKey: c.left.fromKey,
        ply: c.left.ply,
        san: c.left.san,
        uci: c.left.uci,
        expected: c.left.expected,
        latest: c.game.playedAt,
      };
      groups.set(k, g);
    }
    addTo(g, c.outcome);
    if (c.game.playedAt > g.latest) g.latest = c.game.playedAt;
  }
  return [...groups.values()].sort((a, b) => b.games - a.games || b.latest.localeCompare(a.latest));
}

/** Replay a game: UCI moves and the full FEN before each move (fens[i] is before move i; fens[n] the final position). */
export function replayGame(game: Pick<GameRecord, 'moves'>): { ucis: string[]; fens: string[] } {
  let pos = startPosition();
  const ucis: string[] = [];
  const fens: string[] = [makeFen(pos.toSetup())];
  for (const san of game.moves ? game.moves.split(' ') : []) {
    const move = parseSan(pos, san);
    if (!move) break;
    const r = playLegal(pos, move);
    ucis.push(r.played.uci);
    pos = r.pos;
    fens.push(makeFen(pos.toSetup()));
  }
  return { ucis, fens };
}

// ---------------------------------------------------------------- filters

/** Which games count: all time, the last N months, or since a date. */
export type GamesPeriod = 'all' | '3' | '6' | '12' | '24' | 'custom';

export interface GamesFilter {
  speeds: readonly Speed[];
  ratedOnly: boolean;
  period: GamesPeriod;
  /** For period 'custom': YYYY-MM-DD, from the start of that (local) day. */
  from: string;
}

/** Start of the period, or undefined for all time. */
export function periodStart(period: GamesPeriod, from: string, now: Date = new Date()): Date | undefined {
  if (period === 'all') return undefined;
  if (period === 'custom') {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(from);
    return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : undefined;
  }
  const d = new Date(now);
  d.setMonth(d.getMonth() - Number(period));
  return d;
}

export function filterGames(games: readonly GameRecord[], f: GamesFilter, now: Date = new Date()): GameRecord[] {
  const start = periodStart(f.period, f.from, now)?.toISOString();
  return games.filter(
    (g) => f.speeds.includes(g.speed) && (!f.ratedOnly || g.rated) && (!start || g.playedAt >= start),
  );
}

/** "last 6 months", "since 1 Sep 2026", or "" for all time. */
export function periodLabel(period: GamesPeriod, from: string): string {
  if (period === 'all') return '';
  if (period === 'custom') {
    const d = periodStart('custom', from);
    return d ? `since ${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}` : '';
  }
  return `last ${period} months`;
}

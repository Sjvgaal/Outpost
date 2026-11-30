import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createCourse, rootKey } from '../../src/core/course';
import {
  analyseGames,
  gamesFromPgn,
  pgnPlayers,
  filterGames,
  periodLabel,
  fromChesscom,
  fromLichess,
  groupDepartures,
  scorePct,
  entryToPgn,
  gameFromEntry,
  groupEvents,
  openingStats,
  otbAccountIds,
  overview,
  performanceRating,
  averageOpponent,
  NO_EVENT,
  type GameAccount,
  type GameRecord,
} from '../../src/core/games';
import { addSan, keyAfterSan } from './helpers';
import { parseSanLine, startPosition } from '../../src/core/moves';

const lichessAccount: GameAccount = { id: 'a1', site: 'lichess', username: 'MeOnLichess', addedAt: '', gameCount: 0 };
const chesscomAccount: GameAccount = {
  id: 'a2',
  site: 'chesscom',
  username: 'MeOnChessCom',
  addedAt: '',
  gameCount: 0,
};

// Synthetic fixtures in the shape of the real APIs (no real players).
const lichessGame = {
  id: 'AbCdEfGh',
  rated: true,
  variant: 'standard',
  speed: 'blitz',
  createdAt: 1794956731049,
  status: 'resign',
  players: {
    white: { user: { name: 'MeOnLichess', id: 'meonlichess' }, rating: 2001 },
    black: { user: { name: 'Opponent1', id: 'opponent1' }, rating: 1990 },
  },
  winner: 'white',
  opening: { eco: 'D02', name: "Queen's Pawn Game", ply: 3 },
  moves: 'd4 d5 Nf3 Nf6 g3 e6',
};

const chesscomGame = {
  url: 'https://www.chess.com/game/live/1',
  pgn: '[Event "Live Chess"]\n[White "Opponent2"]\n[Black "meonchesscom"]\n[Result "1/2-1/2"]\n\n1. d4 {[%clk 0:02:59.9]} 1... Nf6 {[%clk 0:02:59]} 2. c4 e6 1/2-1/2',
  end_time: 1704139243,
  rated: true,
  time_class: 'rapid',
  rules: 'chess',
  initial_setup: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  uuid: 'u-1',
  white: { username: 'Opponent2', rating: 1500, result: 'agreed' },
  black: { username: 'meonchesscom', rating: 1510, result: 'agreed' },
};

describe('game import', () => {
  it('reads Lichess NDJSON games', () => {
    expect(fromLichess(lichessGame, lichessAccount)).toEqual({
      id: 'lichess:AbCdEfGh',
      site: 'lichess',
      accountId: 'a1',
      url: 'https://lichess.org/AbCdEfGh',
      playedAt: new Date(1794956731049).toISOString(),
      speed: 'blitz',
      rated: true,
      white: { name: 'MeOnLichess', rating: 2001 },
      black: { name: 'Opponent1', rating: 1990 },
      myColor: 'white',
      result: '1-0',
      moves: 'd4 d5 Nf3 Nf6 g3 e6',
    });
  });

  it('skips Lichess variants, custom starts and aborted games', () => {
    expect(fromLichess({ ...lichessGame, variant: 'chess960' }, lichessAccount)).toBeUndefined();
    expect(fromLichess({ ...lichessGame, initialFen: '8/8/8/8/8/8/8/8 w - - 0 1' }, lichessAccount)).toBeUndefined();
    expect(fromLichess({ ...lichessGame, status: 'aborted' }, lichessAccount)).toBeUndefined();
    expect(fromLichess({ ...lichessGame, status: 'draw', winner: undefined }, lichessAccount)?.result).toBe('1/2-1/2');
  });

  it('reads Chess.com archive games (case-insensitive username, PGN with clocks)', () => {
    const g = fromChesscom(chesscomGame, chesscomAccount)!;
    expect(g).toMatchObject({
      id: 'chesscom:u-1',
      myColor: 'black',
      result: '1/2-1/2',
      speed: 'rapid',
      moves: 'd4 Nf6 c4 e6',
    });
    expect(fromChesscom({ ...chesscomGame, rules: 'chess960' }, chesscomAccount)).toBeUndefined();
    expect(
      fromChesscom(
        {
          ...chesscomGame,
          white: { ...chesscomGame.white, result: 'win' },
          black: { ...chesscomGame.black, result: 'resigned' },
        },
        chesscomAccount,
      )?.result,
    ).toBe('1-0');
    expect(fromChesscom({ ...chesscomGame, time_class: 'daily' }, chesscomAccount)?.speed).toBe('correspondence');
  });
});

let n = 0;
function game(moves: string, myColor: 'white' | 'black', result: GameRecord['result']): GameRecord {
  return {
    id: `t:${n++}`,
    site: 'lichess',
    accountId: 'a1',
    url: '',
    playedAt: new Date(2026, 0, n).toISOString(),
    speed: 'blitz',
    rated: true,
    white: { name: 'w' },
    black: { name: 'b' },
    myColor,
    result,
    moves,
  };
}

describe('repertoire check', () => {
  const course = () => {
    const c = createCourse({ title: 'x', side: 'white', rootLine: '1.d4' });
    addSan(c, 'd5 Nf3 Nf6 g3');
    addSan(c, 'Nf6 Nf3 g6 g3');
    return c;
  };

  it('finds where the game left the book and who left it', () => {
    const c = course();
    const games = [
      game('d4 d5 Nf3 Nf6 g3 e6', 'white', '1-0'), // end of book after 3.g3 (no Black moves stored)
      game('d4 d5 Nf3 Nf6 c4 e6', 'white', '0-1'), // I played 3.c4 instead of 3.g3
      game('d4 d5 Nf3 c5 dxc5', 'white', '1/2-1/2'), // opponent played 2...c5
      game('e4 e5', 'white', '1-0'), // not in this course
      game('d4 d5', 'black', '0-1'), // wrong colour: ignored
    ];
    const r = analyseGames(c, games);
    expect(r.checks).toHaveLength(4);
    expect(r.total).toEqual({ games: 3, win: 1, draw: 1, loss: 1 });
    const [a, b, d, e] = r.checks;
    expect(a!.endOfBook).toMatchObject({ ply: 5 });
    expect(a!.bookPlies).toBe(4);
    expect(b!.left).toMatchObject({ ply: 4, san: 'c4', by: 'me', expected: ['g3'] });
    expect(d!.left).toMatchObject({ ply: 3, san: 'c5', by: 'opponent', expected: ['Nf6'] });
    expect(e!.inCourse).toBe(false);
  });

  it('counts transpositions into the book as staying in it', () => {
    const c = course();
    // 1.d4 Nf6 2.Nf3 d5 is not stored, but lands on 1.d4 d5 2.Nf3 Nf6.
    const r = analyseGames(c, [game('d4 Nf6 Nf3 d5 g3 c6', 'white', '1-0')]);
    expect(r.checks[0]!.left).toBeUndefined();
    expect(r.checks[0]!.endOfBook).toBeDefined();
  });

  it('enters the course by transposition into the root', () => {
    const c = createCourse({ title: 'x', side: 'white', rootLine: '1.d4 Nf6 2.c4' });
    addSan(c, 'e6 Nc3');
    const r = analyseGames(c, [game('c4 Nf6 d4 e6 Nc3 Bb4', 'white', '1-0')]);
    expect(r.checks[0]).toMatchObject({ inCourse: true, rootPly: 3 });
  });

  it('tallies results per position and move, including moves outside the book', () => {
    const c = course();
    const r = analyseGames(c, [
      game('d4 d5 Nf3 c5', 'white', '1-0'),
      game('d4 d5 Nf3 c5', 'white', '0-1'),
      game('d4 Nf6 Nf3 g6 g3', 'white', '1/2-1/2'),
    ]);
    const root = r.positions.get(rootKey(c))!;
    expect(root).toMatchObject({ games: 3, win: 1, draw: 1, loss: 1 });
    expect(root.moves.get('d7d5')).toMatchObject({ san: 'd5', games: 2, win: 1, loss: 1 });
    const afterNf3 = r.positions.get(keyAfterSan(rootKey(c), 'd5 Nf3'))!;
    expect(afterNf3.moves.get('c7c5')).toMatchObject({ san: 'c5', games: 2 });
    expect(scorePct(root)).toBe(50);
  });

  it('groups departures by position and move', () => {
    const c = course();
    const r = analyseGames(c, [
      game('d4 d5 Nf3 c5', 'white', '1-0'),
      game('d4 d5 Nf3 c5', 'white', '0-1'),
      game('d4 d5 Nf3 Nf6 c4', 'white', '1-0'),
    ]);
    const groups = groupDepartures(r.checks);
    expect(groups.map((g) => [g.by, g.san, g.games])).toEqual([
      ['opponent', 'c5', 2],
      ['me', 'c4', 1],
    ]);
    const afterD5Nf3 = parseSanLine(startPosition(), '1.d4 d5 2.Nf3').moves.at(-1)!.to;
    expect(groups[0]!.fromKey).toBe(afterD5Nf3);
  });
});

describe('games filter', () => {
  const now = new Date('2026-11-28T12:00:00Z');
  const at = (iso: string, extra: Partial<GameRecord> = {}): GameRecord => ({
    ...game('d4', 'white', '1-0'),
    playedAt: iso,
    ...extra,
  });
  const games = [
    at('2026-11-01T10:00:00Z'),
    at('2026-07-01T10:00:00Z'),
    at('2025-06-01T10:00:00Z'),
    at('2026-11-02T10:00:00Z', { speed: 'bullet' }),
    at('2026-11-03T10:00:00Z', { rated: false }),
  ];
  const base = { speeds: ['blitz', 'bullet'] as const, ratedOnly: false, period: 'all' as const, from: '' };

  it('keeps everything for all time', () => {
    expect(filterGames(games, { ...base, speeds: [...base.speeds] }, now)).toHaveLength(5);
  });

  it('keeps the last N months', () => {
    expect(filterGames(games, { ...base, speeds: [...base.speeds], period: '3' }, now)).toHaveLength(3);
    expect(filterGames(games, { ...base, speeds: [...base.speeds], period: '6' }, now)).toHaveLength(4);
    expect(filterGames(games, { ...base, speeds: [...base.speeds], period: '24' }, now)).toHaveLength(5);
  });

  it('keeps games since a date, from the start of that day', () => {
    const r = filterGames(games, { ...base, speeds: [...base.speeds], period: 'custom', from: '2026-11-02' }, now);
    expect(r.map((g) => g.playedAt.slice(0, 10))).toEqual(['2026-11-02', '2026-11-03']);
    // An unreadable date means no date limit.
    expect(filterGames(games, { ...base, speeds: [...base.speeds], period: 'custom', from: '' }, now)).toHaveLength(5);
  });

  it('keeps online or over-the-board games; speed and rated filters are for online games only', () => {
    const otbGame = at('2026-11-04T10:00:00Z', { accountId: 'otb', speed: 'classical', rated: true });
    const all = [...games, otbGame];
    const f = { ...base, speeds: [...base.speeds], otbAccounts: new Set(['otb']) };
    expect(filterGames(all, { ...f, source: 'otb' }, now)).toEqual([otbGame]);
    expect(filterGames(all, { ...f, source: 'online' }, now)).toHaveLength(5);
    // "classical" is not among the speeds, yet the OTB game counts.
    expect(filterGames(all, { ...f, source: 'all' }, now)).toHaveLength(6);
    const accounts: GameAccount[] = [
      { id: 'otb', site: 'pgn', username: 'Me', otb: true, addedAt: '', gameCount: 1 },
      { id: 'p2', site: 'pgn', username: 'Me', addedAt: '', gameCount: 1 },
      { id: 'l', site: 'lichess', username: 'Me', otb: true, addedAt: '', gameCount: 1 },
    ];
    expect([...otbAccountIds(accounts)]).toEqual(['otb']);
  });

  it('combines period with speed and rated filters', () => {
    expect(filterGames(games, { speeds: ['blitz'], ratedOnly: true, period: '6', from: '' }, now)).toHaveLength(2);
  });

  it('labels the period', () => {
    expect(periodLabel('all', '')).toBe('');
    expect(periodLabel('6', '')).toBe('last 6 months');
    expect(periodLabel('custom', '2026-09-01')).toMatch(/^since .*2026/);
  });
});

describe('PGN games', () => {
  const pgn = `[Event "Club championship"]
[Site "Utrecht"]
[Date "2025.10.04"]
[White "Me Myself"]
[Black "Club Rival"]
[Result "1-0"]
[WhiteElo "1850"]
[BlackElo "1790"]

1. d4 d5 2. Nf3 Nf6 3. g3 { a note } (3. c4) 3... e6 1-0

[Event "Blitz"]
[Date "2025.11.01"]
[White "Someone Else"]
[Black "me myself"]
[Result "0-1"]
[TimeControl "180+2"]

1. e4 c5 0-1

[Event "Unfinished"]
[White "Me Myself"]
[Black "X"]
[Result "*"]

1. d4 *

[Event "960"]
[Variant "Chess960"]
[White "Me Myself"]
[Black "X"]
[Result "1-0"]

1. e4 1-0
`;
  const account: GameAccount = { id: 'p', site: 'pgn', username: 'Me Myself', addedAt: '', gameCount: 0 };

  it('lists players by number of games', () => {
    expect(pgnPlayers(pgn)[0]).toEqual({ name: 'Me Myself', games: 3 });
  });

  it('imports finished standard games you played, main line only', () => {
    const games = gamesFromPgn(pgn, account);
    expect(games).toHaveLength(2);
    expect(games[0]).toMatchObject({
      site: 'pgn',
      myColor: 'white',
      result: '1-0',
      speed: 'classical',
      moves: 'd4 d5 Nf3 Nf6 g3 e6',
      white: { name: 'Me Myself', rating: 1850 },
      playedAt: '2025-10-04T12:00:00.000Z',
    });
    expect(games[1]).toMatchObject({ myColor: 'black', speed: 'blitz' });
  });

  it('gives a stable id, so importing twice does not duplicate', () => {
    expect(gamesFromPgn(pgn, account).map((g) => g.id)).toEqual(gamesFromPgn(pgn, account).map((g) => g.id));
    expect(gamesFromPgn(pgn + '\n' + pgn, account)).toHaveLength(2);
  });
});

describe('import vectors shared with the backend (testdata/game-import-vectors.json)', () => {
  interface Vector {
    name: string;
    account: GameAccount;
    raw: unknown;
    expected: unknown;
  }
  const vectors = JSON.parse(
    readFileSync(new URL('../../../testdata/game-import-vectors.json', import.meta.url), 'utf8'),
  ) as { lichess: Vector[]; chesscom: Vector[] };
  it.each(vectors.lichess.map((v) => [v.name, v] as const))('Lichess: %s', (_, v) => {
    expect(fromLichess(v.raw, v.account) ?? null).toEqual(v.expected);
  });
  it.each(vectors.chesscom.map((v) => [v.name, v] as const))('Chess.com: %s', (_, v) => {
    expect(fromChesscom(v.raw, v.account) ?? null).toEqual(v.expected);
  });
});

describe('performance and openings', () => {
  const g = (
    myColor: 'white' | 'black',
    result: GameRecord['result'],
    opp?: number,
    extra: Partial<GameRecord> = {},
  ) => {
    const base = game('d4', myColor, result);
    const opponent = { name: 'Opp', ...(opp ? { rating: opp } : {}) };
    return {
      ...base,
      white: myColor === 'white' ? base.white : opponent,
      black: myColor === 'black' ? base.black : opponent,
      ...extra,
    };
  };

  it('counts results per colour with the average opponent and a performance rating', () => {
    const games = [g('white', '1-0', 1800), g('white', '1/2-1/2', 2000), g('black', '1-0', 1900), g('black', '0-1')];
    const o = overview(games);
    expect(o.white).toMatchObject({ games: 2, win: 1, draw: 1, loss: 0 });
    expect(o.black).toMatchObject({ games: 2, win: 1, draw: 0, loss: 1 });
    expect(o.all.games).toBe(4);
    expect(averageOpponent(o.white)).toBe(1900);
    // Below three rated games there is no performance rating.
    expect(performanceRating(o.white)).toBeUndefined();
    // 1800 (win), 2000 (draw), 1900 (loss): (5700 + 400 × 0) / 3.
    expect(performanceRating(o.all)).toBe(1900);
    const strong = overview([g('white', '1-0', 2000), g('white', '1-0', 2000), g('white', '1/2-1/2', 2000)]);
    expect(performanceRating(strong.all)).toBe(2267);
  });

  it('groups by opening family and variation per colour, most played first', () => {
    const named = [
      { game: g('white', '1-0'), family: 'Grünfeld Defense', variation: 'Fianchetto (g3)' },
      { game: g('white', '0-1'), family: "King's Indian Defense", variation: 'Fianchetto (g3)' },
      { game: g('white', '1-0'), family: "King's Indian Defense", variation: 'Fianchetto (g3)' },
      { game: g('white', '1-0'), family: "King's Indian Defense", variation: 'Main lines (c4)' },
      { game: g('black', '1/2-1/2'), family: 'Caro-Kann Defense', variation: 'Advance Variation' },
    ].map((n, i) => ({ ...n, game: { ...n.game, id: `g${i}` } }));
    const byId = new Map(named.map((n) => [n.game.id, n]));
    const s = openingStats(
      named.map((n) => n.game),
      (x) => byId.get(x.id)!,
    );
    expect(s.white.map((f) => [f.family, f.games])).toEqual([
      ["King's Indian Defense", 3],
      ['Grünfeld Defense', 1],
    ]);
    expect(s.white[0]!.variations.map((v) => [v.variation, v.games, v.win])).toEqual([
      ['Fianchetto (g3)', 2, 1],
      ['Main lines (c4)', 1, 1],
    ]);
    expect(s.black[0]).toMatchObject({ family: 'Caro-Kann Defense', draw: 1 });
  });

  it('groups over-the-board games by event, the latest event first', () => {
    const games = [
      g('white', '1-0', 1800, { id: 'a2', event: 'Club 2025', round: '2', playedAt: '2025-10-11T12:00:00.000Z' }),
      g('black', '1/2-1/2', 1900, { id: 'a1', event: 'Club 2025', round: '1', playedAt: '2025-10-04T12:00:00.000Z' }),
      g('white', '0-1', 2000, { id: 'b1', event: 'Open 2026', round: '1', playedAt: '2026-05-01T12:00:00.000Z' }),
      g('white', '1-0', 2000, { id: 'x', playedAt: '2026-06-01T12:00:00.000Z' }),
    ];
    const events = groupEvents(games);
    expect(events.map((e) => [e.event, e.records.length])).toEqual([
      ['Open 2026', 1],
      ['Club 2025', 2],
      [NO_EVENT, 1],
    ]);
    expect(events[1]!.records.map((x) => x.id)).toEqual(['a1', 'a2']);
    expect(events[1]).toMatchObject({
      win: 1,
      draw: 1,
      from: '2025-10-04T12:00:00.000Z',
      to: '2025-10-11T12:00:00.000Z',
    });
  });

  it('turns a game entered by hand into the same game as its PGN import', () => {
    const account: GameAccount = { id: 'o', site: 'pgn', username: 'Me Myself', otb: true, addedAt: '', gameCount: 0 };
    const entry = {
      white: 'Me Myself',
      black: 'Club Rival',
      whiteElo: 1850,
      blackElo: 1790,
      result: '1-0' as const,
      date: '2025-10-04',
      event: 'Club championship',
      round: '3',
      sans: ['d4', 'd5', 'Nf3', 'Nf6', 'g3', 'e6'],
    };
    const r = gameFromEntry(entry, account)!;
    expect(r).toMatchObject({
      myColor: 'white',
      moves: 'd4 d5 Nf3 Nf6 g3 e6',
      event: 'Club championship',
      round: '3',
      black: { name: 'Club Rival', rating: 1790 },
      playedAt: '2025-10-04T12:00:00.000Z',
    });
    expect(gamesFromPgn(entryToPgn(entry), account)[0]!.id).toBe(r.id);
    // Not a game you played: no record.
    expect(gameFromEntry({ ...entry, white: 'Someone' }, account)).toBeUndefined();
  });
});

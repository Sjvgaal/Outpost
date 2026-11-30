import { expect, test } from './fixtures';
import type { Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { newCourse, newMoveRow, play, row } from './helpers';

// Synthetic games in the shape of the real APIs.
const lichessGame = (id: string, moves: string, winner: 'white' | 'black' | undefined, createdAt: number) => ({
  id,
  rated: true,
  variant: 'standard',
  speed: 'blitz',
  createdAt,
  status: winner ? 'resign' : 'draw',
  players: {
    white: { user: { name: 'MeOnLichess', id: 'meonlichess' }, rating: 2000 },
    black: { user: { name: `Opp${id}`, id: `opp${id.toLowerCase()}` }, rating: 1980 },
  },
  ...(winner ? { winner } : {}),
  moves,
});

const LICHESS_GAMES = [
  lichessGame('g1', 'd4 d5 Nf3 Nf6 g3 e6', 'white', 1_790_000_000_000), // end of book, win
  lichessGame('g2', 'd4 d5 Nf3 c5 dxc5', 'black', 1_790_000_100_000), // opponent left (2...c5), loss
  lichessGame('g3', 'd4 d5 c4 e6', undefined, 1_790_000_200_000), // I left (2.c4), draw
];

const CHESSCOM_MONTH = 'https://api.chess.com/pub/player/meonchesscom/games/2026/10';
const chesscomGames = {
  games: [
    {
      url: 'https://www.chess.com/game/live/42',
      uuid: 'cc-42',
      pgn: '[White "MeOnChessCom"]\n[Black "Someone"]\n[Result "1-0"]\n\n1. d4 {[%clk 0:03:00]} 1... d5 2. Nf3 c5 3. dxc5 1-0',
      end_time: 1_790_100_000,
      rated: true,
      time_class: 'blitz',
      rules: 'chess',
      white: { username: 'MeOnChessCom', rating: 1500, result: 'win' },
      black: { username: 'Someone', rating: 1490, result: 'resigned' },
    },
  ],
};

async function mockSites(page: Page, opts: { expectToken?: string } = {}) {
  await page.route('**/api/explorer?**', (r) => r.fulfill({ json: { white: 0, draws: 0, black: 0, moves: [] } }));
  await page.route('https://lichess.org/api/games/user/**', (r) => {
    if (opts.expectToken && r.request().headers()['authorization'] !== `Bearer ${opts.expectToken}`) {
      return r.fulfill({ status: 401, json: { error: 'no token' } });
    }
    const since = Number(new URL(r.request().url()).searchParams.get('since') ?? 0);
    const body = LICHESS_GAMES.filter((g) => g.createdAt >= since)
      .map((g) => JSON.stringify(g))
      .join('\n');
    return r.fulfill({ status: 200, headers: { 'content-type': 'application/x-ndjson' }, body: body + '\n' });
  });
  await page.route('https://api.chess.com/pub/player/meonchesscom/games/archives', (r) =>
    r.fulfill({ json: { archives: [CHESSCOM_MONTH] } }),
  );
  await page.route(CHESSCOM_MONTH, (r) => r.fulfill({ json: chesscomGames }));
}

async function repertoire(page: Page) {
  page.on('dialog', (d) => void d.accept());
  await newCourse(page, 'My d4', '1.d4');
  await play(newMoveRow(page).getByTestId('row-board'), ['d7d5', 'g1f3', 'g8f6', 'g2g3']);
  await newMoveRow(page).getByTestId('add-line').click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
}

test('download games from Lichess and Chess.com and compare them with the repertoire', async ({ page }) => {
  test.setTimeout(60_000);
  await mockSites(page);
  await repertoire(page);

  await page.goto('/#/settings/accounts');
  await page.getByTestId('add-username').fill('MeOnLichess');
  await page.getByTestId('add-account').click();
  await page.getByTestId('add-site').selectOption('chesscom');
  await page.getByTestId('add-username').fill('MeOnChessCom');
  await page.getByTestId('add-account').click();

  const lichess = page.locator('[data-testid="account"][data-site="lichess"]');
  const chesscom = page.locator('[data-testid="account"][data-site="chesscom"]');
  await expect(lichess.getByTestId('account-status')).toContainText('3 games');
  await expect(chesscom.getByTestId('account-status')).toContainText('1 game ·');
  await expect(lichess).toContainText('not logged in');
  // A second sync only adds what is new.
  await lichess.getByTestId('sync').click();
  await expect(lichess.getByTestId('account-status')).toContainText('3 games');

  await page.goto('/#/games');

  // 4 games as White reach 1.d4: +2 =1 −1 → 63%.
  const summary = page.getByTestId('report-summary');
  await expect(summary).toContainText(/4\s*games in this repertoire/);
  await expect(summary).toContainText('63%');
  await expect(page.getByTestId('deviations-me')).toContainText('2. c4');
  await expect(page.getByTestId('deviations-opponent')).toContainText('2... c5');
  await expect(page.getByTestId('deviations-opponent')).toContainText('1. d4 d5 2. Nf3');
  await expect(page.getByTestId('game-row')).toHaveCount(4);

  // A game opens in the viewer, and from there in Analyse mode (from the course root, in the game's move order).
  await page.getByTestId('game-row').filter({ hasText: 'Someone' }).getByTestId('view-game').click();
  await expect(page.getByTestId('game-viewer')).toContainText('Left the book at 2... c5');
  await page.getByRole('button', { name: 'Analyse from here' }).click();
  await expect(page.getByTestId('analyse-mode')).toBeVisible();
  await expect(page.getByTestId('move-tree')).toContainText('1... d5 2. Nf3 c5');
  await page.getByTestId('close-focus').click();

  // The course page shows your results per move, and 2...c5 as a move you met but did not prepare.
  await page.getByTestId('deviations-opponent').getByRole('link', { name: 'Open' }).first().click();
  await expect(page.getByTestId('breadcrumb')).toContainText('2. Nf3');
  await expect(row(page, 'Nf6').getByTestId('row-mine')).toContainText('You · 1');
  await expect(row(page, 'c5').getByTestId('gap')).toBeVisible();
  await expect(row(page, 'c5').getByTestId('row-mine')).toContainText('You · 2');
  await expect(page.getByTestId('anchor-mine')).toContainText('Your games here: 3');
});

test('log in with Lichess (PKCE) for faster downloads', async ({ page, baseURL }) => {
  test.setTimeout(60_000);
  await mockSites(page, { expectToken: 'tok-123' });
  let challenge = '';
  await page.route('https://lichess.org/oauth?**', (r) => {
    const u = new URL(r.request().url());
    challenge = u.searchParams.get('code_challenge')!;
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(u.searchParams.get('redirect_uri')).toBe(`${baseURL}/`);
    expect(u.searchParams.get('username')).toBe('MeOnLichess');
    const back = `${u.searchParams.get('redirect_uri')}?code=code-1&state=${u.searchParams.get('state')}`;
    // Stand-in for the Lichess consent page: send the browser straight back.
    return r.fulfill({ contentType: 'text/html', body: `<meta http-equiv="refresh" content="0;url=${back}">` });
  });
  await page.route('https://lichess.org/api/token', (r) => {
    const body = new URLSearchParams(r.request().postData() ?? '');
    const verifier = body.get('code_verifier')!;
    const ok =
      body.get('code') === 'code-1' &&
      createHash('sha256').update(verifier).digest('base64url') === challenge &&
      body.get('client_id') === 'outpost';
    return r.fulfill(
      ok
        ? { json: { token_type: 'Bearer', access_token: 'tok-123', expires_in: 31536000 } }
        : { status: 400, json: {} },
    );
  });
  await page.route('https://lichess.org/api/account', (r) =>
    r.fulfill(
      r.request().headers()['authorization'] === 'Bearer tok-123'
        ? { json: { username: 'MeOnLichess' } }
        : { status: 401, json: {} },
    ),
  );

  await page.goto('/#/settings/accounts');
  await page.getByTestId('add-username').fill('MeOnLichess');
  await page.getByTestId('add-account').click();
  const lichess = page.locator('[data-testid="account"][data-site="lichess"]');
  // Without the token the mocked server refuses (401): the sync fails visibly.
  await expect(lichess.getByTestId('account-status')).toContainText('Lichess answered 401');

  await lichess.getByTestId('lichess-login').click();
  await expect(page).toHaveURL(/#\/settings\/accounts$/);
  await expect(lichess).toContainText('logged in');
  await expect(lichess.getByTestId('account-status')).toContainText('3 games');
  await expect(page.locator('[data-testid="account"]')).toHaveCount(1);
});

test.describe('period filter', () => {
  test.use({ timezoneId: 'Europe/Amsterdam', locale: 'en-GB' });

  test('only games from the chosen period count, in the report and on the course page', async ({ page }) => {
    test.setTimeout(60_000);
    await mockSites(page);
    await repertoire(page);
    await page.goto('/#/settings/accounts');
    await page.getByTestId('add-username').fill('MeOnLichess');
    await page.getByTestId('add-account').click();
    await page.getByTestId('add-site').selectOption('chesscom');
    await page.getByTestId('add-username').fill('MeOnChessCom');
    await page.getByTestId('add-account').click();
    await expect(
      page.locator('[data-testid="account"][data-site="lichess"]').getByTestId('account-status'),
    ).toContainText('3 games');
    await page.goto('/#/games');
    const summary = page.getByTestId('report-summary');
    await expect(summary).toContainText(/4\s*games in this repertoire/);

    // The Lichess games are from 21 Sep 2026, the Chess.com game from 22 Sep 2026.
    await page.getByTestId('games-period').selectOption('custom');
    await page.getByTestId('games-from').fill('2026-09-22');
    await page.getByTestId('games-from').dispatchEvent('change');
    await expect(summary).toContainText(/1\s*game in this repertoire \(as white\), since 22 Sept? 2026/);
    await expect(page.getByTestId('game-row')).toHaveCount(1);

    // The course page follows the same setting.
    await page.getByTestId('deviations-opponent').getByRole('link', { name: 'Open' }).first().click();
    await expect(page.getByTestId('anchor-mine')).toContainText('Your games here: 1');
    await expect(page.getByTestId('anchor-mine')).toContainText(/since 22 Sept? 2026/);

    // Back to all time.
    await page.goto('/#/games');
    await page.getByTestId('games-period').selectOption('all');
    await expect(summary).toContainText(/4\s*games in this repertoire \(as white\)/);
    await expect(summary).not.toContainText('since');
  });
});

test.describe('phase 5: PGN games, viewer, date limit', () => {
  test.use({ timezoneId: 'Europe/Amsterdam', locale: 'en-GB' });

  const PGN = `[Event "Club"]
[Date "2025.10.04"]
[White "Me Myself"]
[Black "Club Rival"]
[Result "0-1"]

1. d4 d5 2. Nf3 c5 3. dxc5 e6 0-1

[Event "Club"]
[Date "2025.10.11"]
[White "Me Myself"]
[Black "Another"]
[Result "1-0"]

1. d4 d5 2. Nf3 Nf6 3. g3 c6 1-0
`;

  test('import PGN games, view one, write a game note and copy it into the course', async ({ page }) => {
    test.setTimeout(60_000);
    await mockSites(page);
    await repertoire(page);
    await page.goto('/#/settings/accounts');
    await page.getByTestId('import-pgn-games').click();
    await page.getByTestId('pgn-games-text').fill(PGN);
    await expect(page.getByTestId('pgn-games-me')).toHaveValue('Me Myself');
    await page.getByTestId('pgn-games-import').click();
    const pgnCard = page.locator('[data-testid="account"][data-site="pgn"]');
    await expect(pgnCard.getByTestId('account-status')).toContainText('2 games');
    await expect(pgnCard.getByTestId('sync')).toHaveCount(0);
    await page.goto('/#/games');
    await expect(page.getByTestId('report-summary')).toContainText(/2\s*games in this repertoire/);

    // The 2...c5 game opens in the viewer where it left the book.
    await page.getByTestId('game-row').filter({ hasText: 'Club Rival' }).getByTestId('view-game').click();
    const viewer = page.getByTestId('game-viewer');
    await expect(viewer).toContainText('Left the book at 2... c5');
    await expect(viewer.getByTestId('viewer-board')).toHaveAttribute(
      'data-fen',
      /^rnbqkbnr\/pp2pppp\/8\/2pp4\/3P4\/5N2\/PPP1PPPP\/RNBQKB1R w KQkq - 0 3$/,
    );
    // Back to 2.Nf3 (in the book): write a note on it and copy it into the course.
    await viewer.getByTestId('viewer-back').click();
    await viewer
      .getByTestId('game-note')
      .getByRole('button', { name: /what happened/i })
      .click();
    await viewer.getByTestId('note-textarea').fill('He played 2...c5 here: prepare it!');
    await viewer.getByTestId('note-textarea').press('Escape');
    await viewer.getByTestId('copy-to-course').click();
    await page.getByTestId('close-focus').click();

    await page.getByTestId('deviations-opponent').getByRole('link', { name: 'Open' }).first().click();
    await expect(page.getByTestId('anchor-note')).toContainText('He played 2...c5 here: prepare it!');
  });

  test('an account can be limited to games since a date', async ({ page }) => {
    test.setTimeout(60_000);
    let sinceParam: string | null = null;
    await mockSites(page);
    await page.route('https://lichess.org/api/games/user/**', (r) => {
      sinceParam = new URL(r.request().url()).searchParams.get('since');
      const since = Number(sinceParam ?? 0);
      const body = LICHESS_GAMES.filter((g) => g.createdAt >= since)
        .map((g) => JSON.stringify(g))
        .join('\n');
      return r.fulfill({ status: 200, headers: { 'content-type': 'application/x-ndjson' }, body: body + '\n' });
    });
    await page.goto('/#/settings/accounts');
    await page.getByTestId('add-username').fill('MeOnLichess');
    // g1..g3 were created on 21 Sep 2026 between 18:53 and 18:57 UTC; from 20:56 local = 18:56 UTC only g3 is newer.
    await page.getByTestId('add-since').fill('2026-09-21');
    await page.getByTestId('add-account').click();
    const card = page.locator('[data-testid="account"][data-site="lichess"]');
    await expect(card.getByTestId('account-status')).toContainText('3 games');
    await expect(card.getByTestId('account-status')).toContainText('since 21/09/2026');
    expect(Number(sinceParam)).toBe(new Date('2026-09-21T00:00:00+02:00').getTime());
  });
});

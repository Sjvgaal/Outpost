import { expect, test } from './fixtures';
import { newCourse, newMoveRow, play } from './helpers';

// Invented players only.
const PGN = `[Event "Club"]
[Date "2025.10.04"]
[White "Me Myself"]
[Black "Rival One"]
[Result "1-0"]

1. d4 Nf6 2. Nf3 g6 1-0

[Event "Club"]
[Date "2025.10.11"]
[White "Me Myself"]
[Black "Rival Two"]
[Result "0-1"]

1. d4 Nf6 2. c4 e6 0-1

[Event "Club"]
[Date "2025.10.18"]
[White "Rival Three"]
[Black "Me Myself"]
[Result "1/2-1/2"]

1. e4 c6 2. d4 d5 1/2-1/2
`;

test.beforeEach(({ page }) => {
  page.on('dialog', (d) => void d.accept());
});

const moves = (page: import('@playwright/test').Page) => page.getByTestId('tree-move');
const move = (page: import('@playwright/test').Page, san: string) =>
  page.locator(`[data-testid="tree-move"][data-san="${san}"]`);

test('opening tree of your games and of a course with your games', async ({ page }) => {
  test.setTimeout(60_000);
  await newCourse(page, 'Tree course', '1.d4');
  await play(newMoveRow(page).getByTestId('row-board'), ['g8f6', 'c2c4']);
  await newMoveRow(page).getByTestId('add-line').click();
  await play(newMoveRow(page).getByTestId('row-board'), ['d7d5']);
  await newMoveRow(page).getByTestId('add-line').click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();

  await page.goto('/#/games');
  await page.getByTestId('import-pgn-games').click();
  await page.getByTestId('pgn-games-text').fill(PGN);
  await page.getByTestId('pgn-games-import').click();
  await expect(page.getByTestId('score-all')).toContainText('3 games');

  // From the main screen: your games as White.
  await page.goto('/#/');
  await page.getByTestId('tree-link').click();
  await expect(page).toHaveURL(/#\/tree\/me\/white$/);
  await expect(page.getByTestId('tree-summary')).toContainText('2 games');
  await expect(moves(page)).toHaveCount(1);
  await move(page, 'd4').click();
  await expect(page.getByTestId('tree-line')).toContainText('1. d4');
  await move(page, 'Nf6').click();
  await expect(moves(page)).toHaveCount(2);
  await expect(move(page, 'Nf3')).toContainText('100%'); // the win
  await expect(move(page, 'c4')).toContainText('0%');
  // ← steps back.
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('tree-line')).not.toContainText('Nf6');

  await page.getByTestId('tree-black').click();
  await page.getByTestId('tree-line').getByRole('button', { name: 'Start' }).click();
  await expect(move(page, 'e4')).toBeVisible();

  // The course, from its own page: course moves first, your other moves as "not in course".
  await page.goto('/#/');
  await page.getByText('Tree course').click();
  await page.getByTestId('tree-button').click();
  await expect(page).toHaveURL(/#\/tree\/course\//);
  await expect(moves(page).first()).toHaveAttribute('data-san', 'Nf6');
  await expect(move(page, 'Nf6')).toContainText('main');
  await expect(move(page, 'd5')).toContainText('book');
  await move(page, 'Nf6').click();
  await expect(move(page, 'c4')).toContainText('main');
  await expect(move(page, 'c4')).toContainText('0%');
  await expect(move(page, 'Nf3')).toContainText('not in course');
  await expect(page.getByTestId('tree-open-course')).toBeVisible();
});

test('look up another player: their own tree, never counted as your games', async ({ page }) => {
  test.setTimeout(60_000);
  const day = 86_400_000;
  const game = (id: string, moves: string, winner: 'white' | 'black', ago: number) => ({
    id,
    rated: true,
    variant: 'standard',
    speed: 'blitz',
    createdAt: Date.now() - ago * day,
    status: 'resign',
    players: {
      white: { user: { name: 'ScoutedPlayer', id: 'scoutedplayer' }, rating: 2100 },
      black: { user: { name: `Opp${id}`, id: `opp${id}` }, rating: 2050 },
    },
    winner,
    moves,
  });
  let asked = '';
  await page.route('https://lichess.org/api/games/user/**', (r) => {
    asked = r.request().url();
    const body = [game('s1', 'e4 c5 Nf3 d6', 'white', 10), game('s2', 'e4 e5 Nf3 Nc6', 'black', 20)]
      .map((g) => JSON.stringify(g))
      .join('\n');
    return r.fulfill({ status: 200, headers: { 'content-type': 'application/x-ndjson' }, body: body + '\n' });
  });

  await page.goto('/#/tree');
  await page.getByTestId('tree-source').selectOption('lookup');
  await page.getByTestId('lookup-username').fill('ScoutedPlayer');
  await page.getByTestId('lookup-go').click();
  await expect(page).toHaveURL(/#\/tree\/player\/[^/]+\/white$/);
  await expect(page.getByTestId('tree-player')).toContainText('2 games');
  // Only the last 12 months were asked for.
  expect(Number(new URL(asked).searchParams.get('since'))).toBeGreaterThan(Date.now() - 370 * day);
  await expect(page.getByTestId('tree-summary')).toContainText('2 games');
  await expect(move(page, 'e4')).toContainText('50%');
  await move(page, 'e4').click();
  await expect(moves(page)).toHaveCount(2);

  // Not your games: My games stays empty; the player is listed in Settings.
  await page.goto('/#/games');
  await expect(page.getByTestId('games-empty')).toBeVisible();
  await expect(page.getByTestId('score-all')).toContainText('No games');
  await page.goto('/#/settings/accounts');
  await expect(page.getByTestId('scouts')).toContainText('ScoutedPlayer');
  await expect(page.getByTestId('accounts').locator('[data-testid="account"]')).toHaveCount(0);

  // "Opening tree" opens the last tree again.
  await page.goto('/#/tree');
  await expect(page).toHaveURL(/#\/tree\/player\/[^/]+\/white\/e2e4$/);
});

import { expect, test } from '@playwright/test';
import { newCourse, play } from './helpers';

const AFTER_D4 = 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1';

test.beforeEach(async ({ page }) => {
  page.on('dialog', (d) => void d.accept());
  await page.route('https://lichess.org/api/cloud-eval**', (r) => r.fulfill({ status: 404, json: {} }));
  // Explorer: after 1.d4 everyone plays 1...d5; after that, no games (so the engine takes over).
  await page.route('**/api/explorer?**', (r) => {
    const fen = new URL(r.request().url()).searchParams.get('fen');
    const json =
      fen === AFTER_D4
        ? {
            white: 400,
            draws: 300,
            black: 300,
            moves: [{ uci: 'd7d5', san: 'd5', white: 400, draws: 300, black: 300 }],
          }
        : { white: 0, draws: 0, black: 0, moves: [] };
    return r.fulfill({ json });
  });
});

test('Play vs computer: explorer moves first, then Stockfish; no eval during play; game opens in Analyse', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await newCourse(page, 'Play', '1.d4');
  await page.getByTestId('anchor-play').click();
  const focus = page.getByTestId('focus-view');
  await expect(focus.getByTestId('play-setup')).toBeVisible();
  await expect(focus.getByTestId('play-elo')).toHaveValue('2200');
  await focus.getByTestId('play-start').click();

  // Black to move: the human-like opponent plays the explorer move 1...d5.
  const moves = focus.getByTestId('play-moves');
  await expect(moves).toContainText('1... d5');
  await expect(focus.getByTestId('engine-lines')).toHaveCount(0);

  // 2.c4: no explorer games any more, so Stockfish answers.
  await play(focus.getByTestId('play-board'), ['c2c4']);
  await expect(moves.getByRole('button')).toHaveCount(3, { timeout: 30_000 });
  await expect(focus).toContainText('Opponent: Stockfish ~2200');
  await expect(focus.getByTestId('engine-lines')).toHaveCount(0);

  await focus.getByTestId('resign').click();
  await expect(focus.getByTestId('play-status')).toContainText('You lost');
  await expect(focus.getByTestId('no-mistakes').or(focus.getByTestId('mistakes'))).toBeVisible({ timeout: 30_000 });

  await focus.getByTestId('analyse-game').click();
  await expect(page.getByTestId('analyse-mode')).toBeVisible();
  await expect(page.getByTestId('move-tree')).toContainText('2. c4');
});

test('Play vs computer in engine style answers with Stockfish from the first move, and takeback works', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await newCourse(page, 'Engine play', '1.d4');
  await page.getByTestId('anchor-play').click();
  const focus = page.getByTestId('focus-view');
  await focus.getByText('Engine from the first move').click();
  await focus.getByTestId('play-start').click();
  await expect(focus).toContainText('Opponent: Stockfish');
  const moves = focus.getByTestId('play-moves');
  await expect(moves.getByRole('button')).toHaveCount(1, { timeout: 30_000 });
  await focus.getByTestId('takeback').click();
  // Taking back to the start: the opponent (to move) plays again.
  await expect(moves.getByRole('button')).toHaveCount(1, { timeout: 30_000 });
});

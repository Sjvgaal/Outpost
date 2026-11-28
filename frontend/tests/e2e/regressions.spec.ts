import { expect, test } from './fixtures';
import type { Locator } from '@playwright/test';
import { newCourse, play } from './helpers';

test.beforeEach(async ({ page }) => {
  page.on('dialog', (d) => void d.accept());
  await page.route('https://lichess.org/api/cloud-eval**', (r) => r.fulfill({ status: 404, json: {} }));
  await page.route('**/api/explorer?**', (r) => r.fulfill({ json: { white: 0, draws: 0, black: 0, moves: [] } }));
});

/** How much narrower the drawn board is than its frame (px); chessground floors to 8 device px. */
async function shrink(board: Locator) {
  const frame = (await board.boundingBox())!;
  const drawn = (await board.locator('cg-container').boundingBox())!;
  return frame.width - drawn.width;
}

/** Distance (px) between a piece's centre and the centre of its square. */
async function pieceOffset(board: Locator, selector: string, square: string, orientation: 'white' | 'black' = 'white') {
  const b = (await board.locator('cg-board').boundingBox())!;
  const p = (await board.locator(selector).first().boundingBox())!;
  const s = b.width / 8;
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]);
  const col = orientation === 'white' ? file : 7 - file;
  const row = orientation === 'white' ? 8 - rank : rank - 1;
  const ex = b.x + (col + 0.5) * s;
  const ey = b.y + (row + 0.5) * s;
  return Math.hypot(p.x + p.width / 2 - ex, p.y + p.height / 2 - ey);
}

async function playAndAnalyse(page: import('@playwright/test').Page) {
  await newCourse(page, 'Regressions', '1.d4');
  await page.getByTestId('anchor-play').click();
  const focus = page.getByTestId('focus-view');
  await focus.getByText('Engine from the first move').click();
  await focus.getByTestId('play-start').click();
  await expect(focus.getByTestId('play-moves').getByRole('button')).toHaveCount(1, { timeout: 30_000 });
  await play(focus.getByTestId('play-board'), ['c2c4']);
  await expect(focus.getByTestId('play-moves').getByRole('button')).toHaveCount(3, { timeout: 30_000 });
  await focus.getByTestId('resign').click();
  await focus.getByTestId('analyse-game').click();
  await expect(page.getByTestId('analyse-mode')).toBeVisible();
}

test('pieces sit on their squares in Analyse after a played game', async ({ page }) => {
  test.setTimeout(60_000);
  await playAndAnalyse(page);
  await page.waitForTimeout(600); // let the overlay animation finish
  const board = page.getByTestId('analyse-board');
  // White's king never moved in this game: it must be centred on e1, and the rook on h1.
  expect(await shrink(board)).toBeLessThan(8);
  expect(await pieceOffset(board, 'piece.white.king', 'e1')).toBeLessThan(3);
  expect(await pieceOffset(board, 'piece.white.rook >> nth=1', 'h1')).toBeLessThan(3);
});

test('the page scrolls again after Play → Analyse → close', async ({ page }) => {
  test.setTimeout(60_000);
  await playAndAnalyse(page);
  await page.getByTestId('close-focus').click();
  await expect(page.getByTestId('focus-view')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.body.style.overflow)).toBe('');
});

test('pieces sit on their squares when Analyse opens, and on the header board after advancing', async ({ page }) => {
  test.setTimeout(60_000);
  await newCourse(page, 'Alignment', '1.d4');
  await page.getByTestId('anchor-analyse').click();
  await page.waitForTimeout(600);
  expect(await shrink(page.getByTestId('analyse-board'))).toBeLessThan(8);
  expect(await pieceOffset(page.getByTestId('analyse-board'), 'piece.white.king', 'e1')).toBeLessThan(3);
  await page.getByTestId('close-focus').click();

  const scratch = page.getByTestId('new-move-row');
  await play(scratch.getByTestId('row-board'), ['d7d5', 'c2c4']);
  await scratch.getByTestId('add-line').click();
  await page.locator('[data-testid="row"][data-san="d5"]').getByTestId('row-header').click();
  await expect(page.getByTestId('breadcrumb')).toContainText('2. c4');
  await page.waitForTimeout(600);
  expect(await shrink(page.getByTestId('anchor-board'))).toBeLessThan(8);
  expect(await pieceOffset(page.getByTestId('anchor-board'), 'piece.white.king', 'e1')).toBeLessThan(2);
  expect(await pieceOffset(page.getByTestId('anchor-board'), 'piece.black.king', 'e8')).toBeLessThan(2);
});

import { expect, type Locator, type Page } from '@playwright/test';

/** Click a square on a chessground board (click-click move, which also works with touch). */
export async function clickSquare(board: Locator, square: string, orientation: 'white' | 'black' = 'white') {
  const box = await board.boundingBox();
  if (!box) throw new Error('board not visible');
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]);
  const s = box.width / 8;
  const col = orientation === 'white' ? file : 7 - file;
  const row = orientation === 'white' ? 8 - rank : rank - 1;
  await board.click({ position: { x: (col + 0.5) * s, y: (row + 0.5) * s } });
}

/** Play UCI moves on a board, waiting for each to land. */
export async function play(board: Locator, ucis: string[], orientation: 'white' | 'black' = 'white', pauseMs = 0) {
  for (const uci of ucis) {
    const before = await board.getAttribute('data-fen');
    await clickSquare(board, uci.slice(0, 2), orientation);
    if (pauseMs) await board.page().waitForTimeout(pauseMs);
    await clickSquare(board, uci.slice(2, 4), orientation);
    await expect(board).not.toHaveAttribute('data-fen', before ?? '');
  }
}

export async function newCourse(page: Page, title: string, rootLine: string, side: 'white' | 'black' = 'white') {
  await page.goto('/');
  await page.getByTestId('new-course').first().click();
  await page.getByTestId('new-title').fill(title);
  if (side === 'black') await page.getByTestId('new-course-dialog').getByText('Black', { exact: true }).click();
  await page.getByTestId('new-root').fill(rootLine);
  await page.getByTestId('create-course').click();
  await expect(page.getByTestId('anchor-board')).toBeVisible();
}

export const newMoveRow = (page: Page) => page.getByTestId('new-move-row');
export const row = (page: Page, san: string) => page.locator(`[data-testid="row"][data-san="${san}"]`);

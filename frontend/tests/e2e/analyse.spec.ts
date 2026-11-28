import { expect, test } from '@playwright/test';
import { newCourse, newMoveRow, play, row } from './helpers';

test.beforeEach(async ({ page }) => {
  page.on('dialog', (d) => void d.accept());
  await page.route('**/api/explorer?**', (r) => r.fulfill({ json: { white: 0, draws: 0, black: 0, moves: [] } }));
  await page.route('https://lichess.org/api/cloud-eval**', (r) => r.fulfill({ status: 404, json: {} }));
});

test('Analyse from an out-of-book row: engine lines, add line, save and reopen from the chip', async ({ page }) => {
  test.setTimeout(60_000);
  await newCourse(page, 'Analyse', '1.d4');
  await play(newMoveRow(page).getByTestId('row-board'), ['d7d5', 'c2c4']);
  await newMoveRow(page).getByTestId('add-line').click();

  // Leave the book on the d5 row: 2.c4 (book) e5 (not stored).
  const d5 = row(page, 'd5');
  await play(d5.getByTestId('row-board'), ['c2c4', 'e7e5']);
  await expect(d5.getByTestId('out-of-book')).toContainText('Out of book after 2. c4');
  await d5.getByTestId('oob-analyse').click();

  const focus = page.getByTestId('focus-view');
  await expect(focus).toBeVisible();
  const board = focus.getByTestId('analyse-board');
  await expect(board).toHaveAttribute(
    'data-fen',
    /^rnbqkbnr\/ppp2ppp\/8\/3pp3\/2PP4\/8\/PP2PPPP\/RNBQKBNR w KQkq - 0 3$/,
  );
  await expect(focus.getByTestId('engine-score')).toBeVisible({ timeout: 30_000 });
  await expect(focus.getByTestId('move-tree')).toContainText('2... e5');

  // Continue the analysis and add the line to the course.
  await play(board, ['d4e5']);
  await expect(focus.getByTestId('move-tree')).toContainText('3. dxe5');
  await focus.getByTestId('analyse-add-line').click();
  await expect(page.getByText('Added 2 moves to the course').last()).toBeVisible();
  await focus.getByTestId('analyse-save').click();
  await focus.getByTestId('close-focus').click();
  await expect(focus).toHaveCount(0);

  // Advance into 1...d5 (auto-advance 2.c4): the new book move e5 and the analysis chip are there.
  await row(page, 'd5').getByTestId('row-header').click();
  await expect(page.getByTestId('breadcrumb')).toContainText('2. c4');
  await expect(row(page, 'e5')).toBeVisible();
  await page.getByRole('button', { name: /📈/ }).first().click();
  await expect(page.getByTestId('focus-view').getByTestId('analyse-board')).toHaveAttribute(
    'data-fen',
    'rnbqkbnr/ppp2ppp/8/3pP3/2P5/8/PP2PPPP/RNBQKBNR b KQkq - 0 3',
  );
  await expect(page.getByTestId('focus-view').getByTestId('move-tree')).toContainText('3. dxe5');
});

test('moves can be played click-click while the engine is streaming updates', async ({ page }) => {
  test.setTimeout(60_000);
  await newCourse(page, 'Busy engine', '1.d4');
  await page.getByTestId('anchor-analyse').click();
  const focus = page.getByTestId('focus-view');
  await expect(focus.getByTestId('engine-score')).toBeVisible({ timeout: 30_000 });
  // Pause between selecting and dropping so engine updates land in between.
  await play(focus.getByTestId('analyse-board'), ['d7d5', 'c2c4', 'e7e6', 'b1c3'], 'white', 700);
  await expect(focus.getByTestId('move-tree')).toContainText('3. Nc3');
});

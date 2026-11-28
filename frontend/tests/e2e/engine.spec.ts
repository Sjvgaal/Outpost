import { expect, test } from '@playwright/test';
import { newCourse, newMoveRow, play, row } from './helpers';

test.beforeEach(async ({ page }) => {
  page.on('dialog', (d) => void d.accept());
  await page.route('**/api/explorer?**', (r) => r.fulfill({ json: { white: 0, draws: 0, black: 0, moves: [] } }));
});

test('local Stockfish analyses only the active row and follows it', async ({ page }) => {
  test.setTimeout(60_000);
  await page.route('https://lichess.org/api/cloud-eval**', (r) =>
    r.fulfill({ status: 404, json: { error: 'Not found' } }),
  );
  await newCourse(page, 'Engine', '1.d4');
  await play(newMoveRow(page).getByTestId('row-board'), ['d7d5', 'c2c4']);
  await newMoveRow(page).getByTestId('add-line').click();
  await play(newMoveRow(page).getByTestId('row-board'), ['g8f6', 'c2c4']);
  await newMoveRow(page).getByTestId('add-line').click();

  await page.getByTestId('engine-toggle').click();
  // The engine follows the last row touched; that was the new-move board.
  await expect(newMoveRow(page).getByTestId('engine-lines')).toBeVisible();
  await row(page, 'd5').dispatchEvent('pointerup');
  await expect(row(page, 'd5').getByTestId('engine-score')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('engine-lines')).toHaveCount(1);
  await expect(row(page, 'd5').getByTestId('engine-lines')).toContainText('Stockfish 19 lite');

  // Touching another row moves the analysis there.
  await row(page, 'Nf6').dispatchEvent('pointerup');
  await expect(row(page, 'Nf6').getByTestId('engine-score')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('engine-lines')).toHaveCount(1);

  await page.getByTestId('engine-toggle').click();
  await expect(page.getByTestId('engine-lines')).toHaveCount(0);
});

test('Lichess cloud eval is used when the position is in the cloud', async ({ page }) => {
  await page.route('https://lichess.org/api/cloud-eval**', (r) =>
    r.fulfill({
      json: {
        depth: 45,
        knodes: 99999,
        pvs: [
          { moves: 'c2c4 e7e6 b1c3', cp: 31 },
          { moves: 'g1f3 g8f6', cp: 25 },
        ],
      },
    }),
  );
  await newCourse(page, 'Cloud', '1.d4');
  await play(newMoveRow(page).getByTestId('row-board'), ['d7d5']);
  await newMoveRow(page).getByTestId('add-line').click();
  await page.getByTestId('engine-toggle').click();
  await row(page, 'd5').dispatchEvent('pointerup');
  const lines = row(page, 'd5').getByTestId('engine-lines');
  await expect(lines).toContainText('Lichess cloud');
  await expect(lines.getByTestId('engine-score')).toHaveText('+0.31');
  await expect(lines).toContainText('2. c4 e6 3. Nc3');
});

test('with the engine on, the first tap on a button in another row is not lost', async ({ page }) => {
  test.setTimeout(60_000);
  await page.route('https://lichess.org/api/cloud-eval**', (r) => r.fulfill({ status: 404, json: {} }));
  await newCourse(page, 'Taps', '1.d4');
  await play(newMoveRow(page).getByTestId('row-board'), ['d7d5']);
  await newMoveRow(page).getByTestId('add-line').click();
  await play(newMoveRow(page).getByTestId('row-board'), ['g8f6']);
  await newMoveRow(page).getByTestId('add-line').click();
  await page.getByTestId('engine-toggle').click();
  await row(page, 'Nf6').dispatchEvent('pointerup');
  await expect(row(page, 'Nf6').getByTestId('engine-lines')).toBeVisible();
  // Activating the d5 row inserts its engine box; the tap must still reach the button.
  await row(page, 'd5').getByTestId('row-analyse').click();
  await expect(page.getByTestId('analyse-mode')).toBeVisible();
});

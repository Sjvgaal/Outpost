import { expect, test } from './fixtures';
import { play } from './helpers';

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

1. d4 d5 2. Nf3 Nf6 0-1
`;

test.beforeEach(({ page }) => {
  page.on('dialog', (d) => void d.accept());
});

test('analysis board: your results per position, kept while away, saved as an OTB game', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto('/#/games');
  await page.getByTestId('import-pgn-games').click();
  await page.getByTestId('pgn-games-text').fill(PGN);
  await page.getByTestId('pgn-games-import').click();
  await expect(page.getByTestId('score-all')).toContainText('2 games');

  await page.goto('/#/');
  await page.getByTestId('analysis-link').click();
  const mine = page.getByTestId('analyse-mine');
  await expect(mine).toContainText('Your games as white');
  await expect(mine).toContainText('2 games · score 50%');
  await expect(mine.getByTestId('analyse-mine-move')).toHaveCount(1);

  // Play 1.d4 on the board: both games reached it; 1...Nf6 was the win.
  const board = page.getByTestId('analyse-board');
  await play(board, ['d2d4']);
  await expect(mine.locator('[data-san="Nf6"]')).toContainText('100%');
  await expect(mine.locator('[data-san="d5"]')).toContainText('0%');
  // A move from your games plays it.
  await mine.locator('[data-san="Nf6"]').getByRole('button').click();
  await expect(page.getByTestId('move-tree')).toContainText('1. d4 Nf6');
  await play(board, ['c2c4']);
  await expect(mine).toContainText('none reached this position');

  // The analysis stays while you look elsewhere.
  await page.goto('/#/settings');
  await page.goBack();
  await expect(page.getByTestId('move-tree')).toContainText('1. d4 Nf6 2. c4');

  // Save the line as an over-the-board game: the dialog opens on the details.
  await page.getByTestId('analysis-save-otb').click();
  const dialog = page.getByTestId('otb-dialog');
  await expect(dialog.getByTestId('otb-summary')).toContainText('3 moves: 1. d4 Nf6 2. c4');
  await expect(dialog.getByTestId('otb-me')).toHaveValue('Me Myself');
  await expect(dialog.getByTestId('otb-color')).toHaveValue('white');
  await dialog.getByTestId('otb-opponent').fill('Analysed Rival');
  await dialog.getByTestId('otb-event').fill('Club');
  await dialog.getByTestId('otb-save').click();
  await expect(dialog).not.toBeVisible();
  // It counts as one of your games right away: the saved win reached this position, and 3 games the start.
  await expect(mine).toContainText('1 game · score 100%');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(mine).toContainText('3 games');

  await page.getByTestId('analysis-new').click();
  await expect(page.getByTestId('move-tree')).not.toContainText('1. d4');
});

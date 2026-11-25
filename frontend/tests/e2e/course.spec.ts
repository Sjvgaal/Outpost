import { expect, test } from '@playwright/test';
import { newCourse, newMoveRow, play, row } from './helpers';

test.beforeEach(({ page }) => {
  page.on('dialog', (d) => void d.accept());
});

test('create a 1.d4 course, add lines on the boards, notes persist after reload', async ({ page }) => {
  await newCourse(page, '1.d4 Repertoire', '1.d4');
  const scratch = newMoveRow(page);
  await play(scratch.getByTestId('row-board'), ['g8f6', 'c2c4', 'e7e6']);
  await scratch.getByTestId('add-line').click();
  await expect(row(page, 'Nf6')).toBeVisible();

  await play(newMoveRow(page).getByTestId('row-board'), ['d7d5', 'c2c4']);
  await newMoveRow(page).getByTestId('add-line').click();
  await expect(row(page, 'd5')).toBeVisible();

  const nf6 = row(page, 'Nf6');
  await nf6
    .getByTestId('position-note')
    .getByRole('button', { name: /add a note|plans/i })
    .click();
  await nf6.getByTestId('note-textarea').fill('Indian defences: **flexible**.');
  await nf6.getByTestId('note-textarea').press('Escape');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();

  await page.reload();
  await expect(row(page, 'Nf6').getByTestId('position-note')).toContainText('Indian defences: flexible.');
  await expect(row(page, 'd5')).toBeVisible();
});

test('advancing, auto-advance and going back via the breadcrumb', async ({ page }) => {
  await newCourse(page, 'Nav', '1.d4');
  await play(newMoveRow(page).getByTestId('row-board'), ['g8f6', 'c2c4', 'e7e6', 'g1f3']);
  await newMoveRow(page).getByTestId('add-line').click();

  await row(page, 'Nf6').getByTestId('row-header').click();
  // Auto-advance through the single prepared move 2.c4: rows are Black's replies.
  await expect(row(page, 'e6')).toBeVisible();
  await expect(page.getByTestId('breadcrumb')).toContainText('2. c4');

  await page.getByTestId('breadcrumb').getByRole('button').first().click();
  await expect(row(page, 'Nf6')).toBeVisible();
  await expect(row(page, 'e6')).toHaveCount(0);

  await page.goBack();
  await expect(row(page, 'e6')).toBeVisible();
});

test('a transposition shows the same notes with a "transposed" badge', async ({ page }) => {
  await newCourse(page, 'Transpose', '1.d4');
  await play(newMoveRow(page).getByTestId('row-board'), ['g8f6', 'c2c4', 'e7e6']);
  await newMoveRow(page).getByTestId('add-line').click();

  // Write a note on the position after 1.d4 Nf6 2.c4 e6 from the Nf6 row's board.
  const nf6 = row(page, 'Nf6');
  await play(nf6.getByTestId('row-board'), ['c2c4', 'e7e6']);
  await expect(nf6.getByTestId('transposed')).toHaveCount(0);
  await nf6
    .getByTestId('position-note')
    .getByRole('button', { name: /add a note|plans/i })
    .click();
  await nf6.getByTestId('note-textarea').fill('Nimzo or QGD.');
  await nf6.getByTestId('note-textarea').press('Escape');

  // Reach it with another move order on the scratch board.
  const scratch = newMoveRow(page);
  await play(scratch.getByTestId('row-board'), ['e7e6', 'c2c4', 'g8f6']);
  await expect(scratch.getByTestId('position-note')).toContainText('Nimzo or QGD.');
  await expect(scratch.getByTestId('transposed')).toBeVisible();

  // Out of book: a move nobody stored.
  await play(scratch.getByTestId('row-board'), ['a2a3']);
  await expect(scratch.getByTestId('out-of-book')).toContainText('Out of book after');
});

test('export and re-import a .chessrep.json gives an identical course', async ({ page }) => {
  await newCourse(page, 'Roundtrip', '1.e4', 'black');
  await play(newMoveRow(page).getByTestId('row-board'), ['c7c5', 'g1f3', 'd7d6'], 'black');
  await newMoveRow(page).getByTestId('add-line').click();
  await expect(row(page, 'c5')).toBeVisible();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();

  await page.goto('/');
  const exportOnce = async () => {
    await page.getByTestId('tile-menu').click();
    const download = page.waitForEvent('download');
    await page.getByTestId('export-course').click();
    const d = await download;
    const path = await d.path();
    const fs = await import('node:fs/promises');
    return { name: d.suggestedFilename(), text: await fs.readFile(path!, 'utf8') };
  };
  const first = await exportOnce();
  expect(first.name).toBe('roundtrip.chessrep.json');

  await page.getByTestId('tile-menu').click();
  await page.getByRole('button', { name: 'Delete…' }).click();
  await page.getByTestId('confirm-delete').click();
  await expect(page.getByTestId('course-tile')).toHaveCount(0);

  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('import-course').click();
  await (await chooser).setFiles({ name: first.name, mimeType: 'application/json', buffer: Buffer.from(first.text) });
  await expect(page.getByTestId('course-tile')).toHaveCount(1);

  const second = await exportOnce();
  expect(second.text).toBe(first.text);
});

test('moves that transpose into the repertoire appear as rows with the shared notes', async ({ page }) => {
  await newCourse(page, 'Move orders', '1.d4');
  await play(newMoveRow(page).getByTestId('row-board'), ['d7d5', 'g1f3', 'g8f6', 'g2g3']);
  await newMoveRow(page).getByTestId('add-line').click();
  await play(newMoveRow(page).getByTestId('row-board'), ['g8f6', 'g1f3', 'g7g6']);
  await newMoveRow(page).getByTestId('add-line').click();

  // Note on the position after 1.d4 d5 2.Nf3 Nf6, written from the d5 row's board.
  const d5 = row(page, 'd5');
  await play(d5.getByTestId('row-board'), ['g1f3', 'g8f6']);
  await d5.getByTestId('position-note').getByRole('button', { name: /plans/i }).click();
  await d5.getByTestId('note-textarea').fill('Reversed Grünfeld ideas.');
  await d5.getByTestId('note-textarea').press('Escape');

  // 1...Nf6 → auto-advance 2.Nf3: 2...d5 is offered as a transposition with the same note.
  await row(page, 'Nf6').getByTestId('row-header').click();
  const tp = row(page, 'd5').filter({ has: page.getByTestId('transposition') });
  await expect(tp).toBeVisible();
  await expect(row(page, 'd5')).toHaveCount(1);
  await expect(tp.getByTestId('transposes-to')).toContainText('1. d4 d5 2. Nf3 Nf6');
  await expect(tp.getByTestId('position-note')).toContainText('Reversed Grünfeld ideas.');

  // Advancing keeps our move order in the breadcrumb and continues with the stored 3.g3.
  await tp.getByTestId('row-header').click();
  await expect(page.getByTestId('breadcrumb')).toContainText(/2\. Nf3\s*d5/);
  await expect(page.getByTestId('breadcrumb')).toContainText('3. g3');

  // Storing the move order turns it into a normal row.
  await page.getByTestId('breadcrumb').getByRole('button', { name: '2. Nf3' }).click();
  await row(page, 'd5').getByTestId('add-line').click();
  await expect(row(page, 'd5').getByTestId('transposition')).toHaveCount(0);
});

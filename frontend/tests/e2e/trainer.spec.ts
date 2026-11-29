import { expect, test } from './fixtures';
import type { Page } from '@playwright/test';
import { newCourse, newMoveRow, play, row } from './helpers';

/** White repertoire: 1.d4 d5 2.c4, then 2...e6 3.Nc3 or 2...c6 3.Nf3. Three positions to know. */
async function repertoire(page: Page) {
  page.on('dialog', (d) => void d.accept());
  await newCourse(page, 'Trainer', '1.d4');
  await play(newMoveRow(page).getByTestId('row-board'), ['d7d5', 'c2c4', 'e7e6', 'b1c3']);
  await newMoveRow(page).getByTestId('add-line').click();
  await play(newMoveRow(page).getByTestId('row-board'), ['d7d5', 'c2c4', 'c7c6', 'g1f3']);
  await newMoveRow(page).getByTestId('add-line').click();
  // The position after 1...d5 is critical and has a plan note.
  const d5 = row(page, 'd5');
  await d5.getByTestId('position-note').getByRole('button', { name: /plans/i }).click();
  await d5.getByTestId('note-textarea').fill('Play c4 and pressure d5.');
  await d5.getByTestId('note-textarea').press('Escape');
  await d5.getByTestId('tag-menu').click();
  await d5.getByTestId('tag-popover').locator('[data-tag="critical"]').click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
}

/** The right answer for the position at the end of the shown line. */
function answer(line: string): string {
  if (line.endsWith('e6')) return 'b1c3';
  if (line.endsWith('c6')) return 'g1f3';
  return 'c2c4';
}

test('trains due moves, asks for the plan at critical positions, and schedules them', async ({ page }) => {
  test.setTimeout(90_000);
  await repertoire(page);
  await expect(page.getByTestId('train-button')).toContainText('0 due · 3 new');
  await page.getByTestId('train-button').click();
  await expect(page.getByTestId('trainer-counts')).toContainText('0 due · 3 new');
  await page.getByTestId('trainer-start').click();

  const board = page.getByTestId('trainer-board');
  let sawPlan = false;
  let sawWrong = false;
  for (let i = 0; i < 60; i++) {
    if (await page.getByTestId('trainer-done').isVisible()) break;
    if (await page.getByTestId('show-plan').isVisible()) {
      sawPlan = true;
      await page.getByTestId('show-plan').click();
      await expect(page.getByTestId('trainer-plan')).toContainText('Play c4 and pressure d5.');
      await page.getByTestId('plan-good').click();
      continue;
    }
    if (await page.getByTestId('trainer-prompt').isVisible()) {
      const line = (await page.getByTestId('trainer-line').innerText()).trim();
      if (!sawWrong && answer(line) === 'c2c4') {
        // One wrong try first: e2e4 is legal but not in the repertoire.
        await play(board, ['e2e4']).catch(() => undefined);
        await expect(page.getByTestId('trainer-wrong')).toContainText('e4 is not in your repertoire');
        sawWrong = true;
      }
      await play(board, [answer(line)]);
      continue;
    }
    if (await page.getByTestId('trainer-continue').isVisible()) {
      await page.getByTestId('trainer-continue').click();
      continue;
    }
    await page.waitForTimeout(250);
  }
  expect(sawPlan).toBe(true);
  expect(sawWrong).toBe(true);
  await expect(page.getByTestId('trainer-summary')).toContainText(/3 reviewed · 2 right first time/);

  // Everything is scheduled now: nothing due, nothing new.
  await page.getByRole('button', { name: 'Again' }).click();
  await expect(page.getByTestId('trainer-counts')).toContainText('0 due · 0 new');
  await expect(page.getByTestId('trainer-start')).toHaveCount(0);

  // Practice still works and does not reschedule anything.
  await page.getByTestId('trainer-practice').click();
  await expect(page.getByTestId('trainer-prompt').or(page.getByTestId('trainer-plan'))).toBeVisible();
  await page.getByRole('button', { name: 'End session' }).click();
  await page.getByRole('button', { name: 'Again' }).click();
  await expect(page.getByTestId('trainer-counts')).toContainText('0 due · 0 new');

  // The cards are stored: after a reload the course header agrees.
  await page.getByRole('link', { name: 'Back to the course' }).first().click();
  await page.reload();
  await expect(page.getByTestId('train-button')).not.toContainText('new');
});

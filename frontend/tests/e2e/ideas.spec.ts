import { expect, test } from './fixtures';
import { newCourse, newMoveRow, play, row } from './helpers';

test('wikilinks to idea notes, backlinks to positions, and search', async ({ page }) => {
  test.setTimeout(60_000);
  page.on('dialog', (d) => void d.accept());
  await newCourse(page, 'QGD', '1.d4');
  await play(newMoveRow(page).getByTestId('row-board'), ['d7d5', 'c2c4', 'e7e6']);
  await newMoveRow(page).getByTestId('add-line').click();
  const d5 = row(page, 'd5');
  await d5.getByTestId('position-note').getByRole('button', { name: /plans/i }).click();
  await d5.getByTestId('note-textarea').fill('Later the [[Minority attack]] decides the game.');
  await d5.getByTestId('note-textarea').press('Escape');
  await d5.getByTestId('tag-menu').click();
  await d5.getByTestId('tag-popover').locator('[data-tag="critical"]').click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();

  // The link opens the idea (it does not advance the row).
  await d5.getByRole('link', { name: 'Minority attack' }).click();
  await expect(page).toHaveURL(/#\/idea\/Minority%20attack$/);
  await page.getByTestId('create-idea').click();
  await page
    .getByTestId('idea-body')
    .getByRole('button', { name: /plans, typical/i })
    .click();
  await page.getByTestId('note-textarea').fill('Pawns b4-b5 against the Carlsbad structure. See also [[IQP plans]].');
  await page.getByTestId('note-textarea').press('Escape');
  await expect(page.getByTestId('idea-body').getByRole('link', { name: 'IQP plans' })).toBeVisible();

  // Backlink: the position, with its line, links back into the course.
  const backlinks = page.getByTestId('backlinks');
  await expect(backlinks).toContainText('QGD');
  await expect(backlinks).toContainText('1. d4 d5');
  await backlinks.getByRole('link').first().click();
  await expect(page.getByTestId('breadcrumb')).toContainText('1... d5');

  // The ideas list counts the link.
  await page.goto('/#/ideas');
  await expect(page.getByTestId('idea-list')).toContainText('Minority attack');
  await expect(page.getByTestId('idea-list')).toContainText('1 link');

  // Search finds the idea and the note (idea first), and tags with #.
  await page.goto('/#/search');
  await page.getByTestId('search-input').fill('carlsbad pawns');
  await expect(page.getByTestId('search-count')).toHaveText('1 result');
  await page.getByTestId('search-input').fill('minority');
  await expect(page.getByTestId('search-count')).toHaveText('2 results');
  await expect(page.getByTestId('note-ref').first()).toContainText('Minority attack');
  await expect(page.getByTestId('note-ref').nth(1).locator('mark')).toHaveText('Minority');
  await page.getByTestId('search-input').fill('#critical');
  await expect(page.getByTestId('search-count')).toHaveText('1 result');
  await expect(page.getByTestId('search-results')).toContainText('#critical');
});

import { expect, test } from './fixtures';
import { newCourse, newMoveRow, play, row } from './helpers';

test('row layout, light/dark mode and theme switch from the settings and persist', async ({ page }) => {
  await newCourse(page, 'Appearance', '1.d4');
  await play(newMoveRow(page).getByTestId('row-board'), ['d7d5']);
  await newMoveRow(page).getByTestId('add-line').click();
  const d5 = row(page, 'd5');
  await expect(d5).toHaveAttribute('data-layout', 'rail');

  // Tags live behind the tag button; the popover edits them.
  await expect(d5.locator('[data-tag]')).toHaveCount(0);
  await d5.getByTestId('tag-menu').click();
  await d5.getByTestId('tag-popover').locator('[data-tag="critical"]').click();
  await page.keyboard.press('Escape');
  await expect(d5.getByTestId('tag-popover')).toHaveCount(0);
  await expect(d5.getByTestId('tag-menu')).toHaveAttribute('aria-label', 'Tags: critical');

  await expect(page.getByText('Saved', { exact: true })).toBeVisible();

  // All settings live on the Settings page, reached from the course page's menu.
  await page.locator('summary[aria-label="Settings"]').click();
  await page.getByTestId('all-settings').click();
  await expect(page.getByTestId('settings')).toBeVisible();
  await page.getByTestId('layout-column').click();
  await page.getByTestId('mode-dark').click();
  await page.getByTestId('theme-ocean').click();
  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-mode', 'dark');
  await expect(html).toHaveAttribute('data-theme', 'ocean');
  const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(await bg()).toBe('rgb(21, 23, 26)');

  await page.goBack();
  await expect(d5).toHaveAttribute('data-layout', 'column');
  // The "under the board" layout shows critical as an icon.
  await expect(d5.getByTestId('tag-mark')).toHaveCount(1);

  await page.reload();
  await expect(html).toHaveAttribute('data-mode', 'dark');
  await expect(html).toHaveAttribute('data-theme', 'ocean');
  await expect(row(page, 'd5')).toHaveAttribute('data-layout', 'column');

  await page.goto('/#/settings/appearance');
  await page.getByTestId('mode-light').click();
  await expect(html).toHaveAttribute('data-mode', 'light');
  expect(await bg()).toBe('rgb(244, 246, 248)');
});

import { expect, test } from '../fixtures';
import type { BrowserContext, Page } from '@playwright/test';
import { play, row } from '../helpers';
import { createCourse, device, newUser, openCourse, unique, writeNote, type TestUser } from './server-helpers';

let contexts: BrowserContext[] = [];
let user: TestUser;
test.beforeEach(() => {
  user = newUser();
});
test.afterEach(async () => {
  await Promise.all(contexts.map((c) => c.close()));
  contexts = [];
});

test('a note edited on the iPad appears on the desktop after a refresh', async ({ browser }) => {
  test.setTimeout(60_000);
  const title = unique('Sync');
  const desktop = await device(browser, contexts, user);
  await createCourse(desktop, title);

  const ipad = await device(browser, contexts, user);
  await openCourse(ipad, title);
  await writeNote(ipad, 'd5', 'Written on the iPad');
  await expect(ipad.getByTestId('sync-badge')).toHaveAttribute('data-status', 'synced', { timeout: 15_000 });

  await desktop.reload();
  await openCourse(desktop, title);
  await expect(row(desktop, 'd5').getByTestId('position-note')).toContainText('Written on the iPad');
});

test('an offline edit syncs when the connection comes back', async ({ browser }) => {
  test.setTimeout(60_000);
  const title = unique('Offline');
  const desktop = await device(browser, contexts, user);
  await createCourse(desktop, title);
  const ipad = await device(browser, contexts, user);
  await openCourse(ipad, title);

  await ipad.context().setOffline(true);
  await writeNote(ipad, 'Nf6', 'Written offline');
  await expect(ipad.getByTestId('sync-badge')).toHaveAttribute('data-status', 'offline', { timeout: 15_000 });

  await ipad.context().setOffline(false);
  await ipad.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(ipad.getByTestId('sync-badge')).toHaveAttribute('data-status', 'synced', { timeout: 15_000 });

  await desktop.reload();
  await openCourse(desktop, title);
  await expect(row(desktop, 'Nf6').getByTestId('position-note')).toContainText('Written offline');
});

test('edits to different notes on two devices are merged', async ({ browser }) => {
  test.setTimeout(60_000);
  const title = unique('Merge');
  const desktop = await device(browser, contexts, user);
  await createCourse(desktop, title);
  const ipad = await device(browser, contexts, user);
  await openCourse(ipad, title);

  // Both devices have the course open and edit different positions without reloading.
  await writeNote(desktop, 'd5', 'Desktop note');
  await writeNote(ipad, 'Nf6', 'iPad note');
  await expect(desktop.getByTestId('sync-badge')).toHaveAttribute('data-status', 'synced', { timeout: 15_000 });
  await expect(ipad.getByTestId('sync-badge')).toHaveAttribute('data-status', 'synced', { timeout: 15_000 });
  // A sync on the desktop brings in the iPad's note while the course stays open.
  await desktop.getByTestId('sync-badge').click();
  await expect(row(desktop, 'Nf6').getByTestId('position-note')).toContainText('iPad note', { timeout: 15_000 });
  await expect(row(desktop, 'd5').getByTestId('position-note')).toContainText('Desktop note');

  await ipad.reload();
  await expect(row(ipad, 'd5').getByTestId('position-note')).toContainText('Desktop note');
  await expect(row(ipad, 'Nf6').getByTestId('position-note')).toContainText('iPad note');
});

test('deleting a course on one device removes it on the other', async ({ browser }) => {
  test.setTimeout(60_000);
  const title = unique('Delete');
  const desktop = await device(browser, contexts, user);
  await createCourse(desktop, title);
  const ipad = await device(browser, contexts, user);
  const tile = (p: Page) => p.locator(`[data-testid="course-tile"][data-title="${title}"]`);
  await expect(tile(ipad)).toHaveCount(1);

  await desktop.goto('/');
  await tile(desktop).getByTestId('tile-menu').click();
  await desktop.getByRole('button', { name: 'Delete…' }).click();
  await desktop.getByTestId('confirm-delete').click();
  await expect(tile(desktop)).toHaveCount(0);
  await expect(desktop.getByTestId('sync-badge')).toHaveAttribute('data-status', 'synced', { timeout: 15_000 });

  await ipad.reload();
  await expect(tile(ipad)).toHaveCount(0);
});

test('trainer progress made on one device shows on the other', async ({ browser }) => {
  test.setTimeout(90_000);
  const title = unique('Train');
  const desktop = await device(browser, contexts, user);
  await createCourse(desktop, title); // two positions to know: after 1...d5 (c4) and 1...Nf6 (c4)
  await expect(desktop.getByTestId('train-button')).toContainText('0 due · 2 new');

  await desktop.getByTestId('train-button').click();
  await desktop.getByTestId('trainer-start').click();
  const board = desktop.getByTestId('trainer-board');
  for (let i = 0; i < 40; i++) {
    if (await desktop.getByTestId('trainer-done').isVisible()) break;
    if (await desktop.getByTestId('trainer-prompt').isVisible()) await play(board, ['c2c4']);
    else if (await desktop.getByTestId('trainer-continue').isVisible())
      await desktop.getByTestId('trainer-continue').click();
    else await desktop.waitForTimeout(250);
  }
  await expect(desktop.getByTestId('trainer-summary')).toContainText('2 reviewed');
  await expect(desktop.getByTestId('sync-badge')).toHaveAttribute('data-status', 'synced', { timeout: 15_000 });

  const ipad = await device(browser, contexts, user);
  await openCourse(ipad, title);
  await expect(ipad.getByTestId('train-button')).toContainText(/^Train$/);
});

test('idea notes sync between devices', async ({ browser }) => {
  test.setTimeout(60_000);
  const title = unique('Idea');
  const desktop = await device(browser, contexts, user);
  await desktop.goto('/#/ideas');
  await desktop.getByTestId('new-idea-title').fill(title);
  await desktop.getByTestId('new-idea').click();
  await desktop
    .getByTestId('idea-body')
    .getByRole('button', { name: /plans, typical/i })
    .click();
  await desktop.getByTestId('note-textarea').fill('Written on the desktop');
  await desktop.getByTestId('note-textarea').press('Escape');
  await expect(desktop.getByTestId('idea-body')).toContainText('Written on the desktop'); // saved
  await desktop.goto('/');
  await expect(desktop.getByTestId('sync-badge')).toHaveAttribute('data-status', 'synced', { timeout: 15_000 });

  const ipad = await device(browser, contexts, user);
  await ipad.goto(`/#/idea/${encodeURIComponent(title)}`);
  await expect(ipad.getByTestId('idea-body')).toContainText('Written on the desktop');
});

import { expect, test } from '../fixtures';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { newMoveRow, play, row } from '../helpers';

const PASSWORD = 'e2e-password';

async function login(page: Page) {
  await page.goto('/');
  await page.getByTestId('login-password').fill(PASSWORD);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('new-course')).toBeVisible();
  await expect(page.getByTestId('sync-badge')).toHaveAttribute('data-status', 'synced');
}

/** A second "device": its own browser context (own IndexedDB and cookies). */
async function device(browser: Browser, contexts: BrowserContext[]): Promise<Page> {
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  contexts.push(ctx);
  const page = await ctx.newPage();
  await page.route('**/api/explorer?**', (r) => r.fulfill({ json: { white: 0, draws: 0, black: 0, moves: [] } }));
  await page.route('https://lichess.org/api/cloud-eval**', (r) => r.fulfill({ status: 404, json: {} }));
  await login(page);
  return page;
}

async function createCourse(page: Page, title: string) {
  await page.getByTestId('new-course').first().click();
  await page.getByTestId('new-title').fill(title);
  await page.getByTestId('new-root').fill('1.d4');
  await page.getByTestId('create-course').click();
  await play(newMoveRow(page).getByTestId('row-board'), ['d7d5', 'c2c4']);
  await newMoveRow(page).getByTestId('add-line').click();
  await play(newMoveRow(page).getByTestId('row-board'), ['g8f6', 'c2c4']);
  await newMoveRow(page).getByTestId('add-line').click();
  await expect(page.getByTestId('sync-badge')).toHaveAttribute('data-status', 'synced', { timeout: 15_000 });
}

async function openCourse(page: Page, title: string) {
  await page.goto('/');
  await page.locator(`[data-testid="course-tile"][data-title="${title}"]`).getByRole('link').first().click();
  await expect(page.getByTestId('anchor-board')).toBeVisible();
}

async function writeNote(page: Page, san: string, text: string) {
  const r = row(page, san);
  await r
    .getByTestId('position-note')
    .getByRole('button', { name: /plans|edit/i })
    .first()
    .click();
  await r.getByTestId('note-textarea').fill(text);
  await r.getByTestId('note-textarea').press('Escape');
}

const unique = (name: string) => `${name} ${Math.random().toString(36).slice(2, 8)}`;

let contexts: BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(contexts.map((c) => c.close()));
  contexts = [];
});

test('the server asks for the password', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('login-password').fill('wrong');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('login-error')).toHaveText('Wrong password.');
  await page.getByTestId('login-password').fill(PASSWORD);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('sync-badge')).toHaveText(/Synced/);
});

test('a note edited on the iPad appears on the desktop after a refresh', async ({ browser }) => {
  test.setTimeout(60_000);
  const title = unique('Sync');
  const desktop = await device(browser, contexts);
  await createCourse(desktop, title);

  const ipad = await device(browser, contexts);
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
  const desktop = await device(browser, contexts);
  await createCourse(desktop, title);
  const ipad = await device(browser, contexts);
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
  const desktop = await device(browser, contexts);
  await createCourse(desktop, title);
  const ipad = await device(browser, contexts);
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
  const desktop = await device(browser, contexts);
  await createCourse(desktop, title);
  const ipad = await device(browser, contexts);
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
  const desktop = await device(browser, contexts);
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

  const ipad = await device(browser, contexts);
  await openCourse(ipad, title);
  await expect(ipad.getByTestId('train-button')).toContainText(/^Train$/);
});

test('idea notes sync between devices', async ({ browser }) => {
  test.setTimeout(60_000);
  const title = unique('Idea');
  const desktop = await device(browser, contexts);
  await desktop.goto('/#/ideas');
  await desktop.getByTestId('new-idea-title').fill(title);
  await desktop.getByTestId('new-idea').click();
  await desktop
    .getByTestId('idea-body')
    .getByRole('button', { name: /plans, typical/i })
    .click();
  await desktop.getByTestId('note-textarea').fill('Written on the desktop');
  await desktop.getByTestId('note-textarea').press('Escape');
  await desktop.goto('/');
  await expect(desktop.getByTestId('sync-badge')).toHaveAttribute('data-status', 'synced', { timeout: 15_000 });

  const ipad = await device(browser, contexts);
  await ipad.goto(`/#/idea/${encodeURIComponent(title)}`);
  await expect(ipad.getByTestId('idea-body')).toContainText('Written on the desktop');
});

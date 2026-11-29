import { expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { newMoveRow, play, row } from '../helpers';

/** A user of the test server. The first device of a test creates the account, later ones log in. */
export interface TestUser {
  username: string;
  password: string;
  created: boolean;
}

export const newUser = (): TestUser => ({
  username: `user-${Math.random().toString(36).slice(2, 10)}`,
  password: 'e2e-password',
  created: false,
});

/** Log in (or create the account) on the login page; the app reloads with that user's data. */
export async function login(page: Page, user: TestUser) {
  await page.goto('/');
  if (!user.created) {
    await page.getByTestId('login-switch').click();
    await page.getByTestId('login-username').fill(user.username);
    await page.getByTestId('login-password').fill(user.password);
    await page.getByTestId('login-repeat').fill(user.password);
    user.created = true;
  } else {
    await page.getByTestId('login-username').fill(user.username);
    await page.getByTestId('login-password').fill(user.password);
  }
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('new-course')).toBeVisible();
  await expect(page.getByTestId('account-menu')).toContainText(user.username);
  await expect(page.getByTestId('sync-badge')).toHaveAttribute('data-status', 'synced');
}

/** A "device": its own browser context (own IndexedDB and cookies), logged in as `user`. */
export async function device(browser: Browser, contexts: BrowserContext[], user: TestUser): Promise<Page> {
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  contexts.push(ctx);
  const page = await ctx.newPage();
  page.on('dialog', (d) => void d.accept());
  await page.route('**/api/explorer?**', (r) => r.fulfill({ json: { white: 0, draws: 0, black: 0, moves: [] } }));
  await page.route('https://lichess.org/api/cloud-eval**', (r) => r.fulfill({ status: 404, json: {} }));
  await login(page, user);
  return page;
}

export async function createCourse(page: Page, title: string) {
  await page.getByTestId('new-course').first().click();
  await page.getByTestId('new-title').fill(title);
  await page.getByTestId('new-root').fill('1.d4');
  await page.getByTestId('create-course').click();
  await play(newMoveRow(page).getByTestId('row-board'), ['d7d5', 'c2c4']);
  await newMoveRow(page).getByTestId('add-line').click();
  await expect(row(page, 'd5')).toBeVisible();
  await play(newMoveRow(page).getByTestId('row-board'), ['g8f6', 'c2c4']);
  await newMoveRow(page).getByTestId('add-line').click();
  await expect(row(page, 'Nf6')).toBeVisible();
  await expect(page.getByTestId('sync-badge')).toHaveAttribute('data-status', 'synced', { timeout: 15_000 });
}

export async function openCourse(page: Page, title: string) {
  await page.goto('/');
  await page.locator(`[data-testid="course-tile"][data-title="${title}"]`).getByRole('link').first().click();
  await expect(page.getByTestId('anchor-board')).toBeVisible();
}

export async function writeNote(page: Page, san: string, text: string) {
  const r = row(page, san);
  await r
    .getByTestId('position-note')
    .getByRole('button', { name: /plans|edit/i })
    .first()
    .click();
  await r.getByTestId('note-textarea').fill(text);
  await r.getByTestId('note-textarea').press('Escape');
}

export const unique = (name: string) => `${name} ${Math.random().toString(36).slice(2, 8)}`;

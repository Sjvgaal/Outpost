import { expect, test } from '../fixtures';
import type { BrowserContext } from '@playwright/test';
import { createCourse, device, login, newUser, unique } from './server-helpers';

let contexts: BrowserContext[] = [];
test.afterEach(async () => {
  await Promise.all(contexts.map((c) => c.close()));
  contexts = [];
});

test('create an account, log out, and log in again', async ({ page }) => {
  const user = newUser();
  await login(page, user);
  await page.getByTestId('account-menu').click();
  await page.getByTestId('logout').click();
  await expect(page.getByTestId('login-form')).toBeVisible();

  await page.getByTestId('login-username').fill(user.username);
  await page.getByTestId('login-password').fill('not my password');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('login-error')).toHaveText('Wrong username or password.');
  await page.getByTestId('login-password').fill(user.password);
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('account-menu')).toContainText(user.username);
  await expect(page.getByTestId('sync-badge')).toHaveText(/Synced/);
});

test('a taken username is refused', async ({ page }) => {
  const user = newUser();
  await login(page, user);
  await page.getByTestId('account-menu').click();
  await page.getByTestId('logout').click();
  await page.getByTestId('login-switch').click();
  await page.getByTestId('login-username').fill(user.username.toUpperCase());
  await page.getByTestId('login-password').fill('another password');
  await page.getByTestId('login-repeat').fill('another password');
  await page.getByTestId('login-submit').click();
  await expect(page.getByTestId('login-error')).toHaveText('That username is taken.');
});

test('each user sees only their own courses, also on a shared device', async ({ browser }) => {
  test.setTimeout(60_000);
  const alice = newUser();
  const bob = newUser();
  const title = unique('Alice only');
  const shared = await device(browser, contexts, alice);
  await createCourse(shared, title);
  const tile = shared.locator(`[data-testid="course-tile"][data-title="${title}"]`);

  // Bob logs in on the same browser: Alice's course is neither on the server for him nor on this device.
  await shared.goto('/');
  await shared.getByTestId('account-menu').click();
  await shared.getByTestId('logout').click();
  await expect(shared.getByTestId('login-form')).toBeVisible();
  await login(shared, bob);
  await expect(tile).toHaveCount(0);

  // Alice again: her course is there right away (kept on the device for her).
  await shared.getByTestId('account-menu').click();
  await shared.getByTestId('logout').click();
  await expect(shared.getByTestId('login-form')).toBeVisible();
  await login(shared, alice);
  await expect(tile).toHaveCount(1);
});

const PGN = `[Event "Club"]
[Date "2025.10.04"]
[White "Me Myself"]
[Black "Club Rival"]
[Result "0-1"]

1. d4 d5 2. Nf3 c5 3. dxc5 e6 0-1

[Event "Club"]
[Date "2025.10.11"]
[White "Me Myself"]
[Black "Another"]
[Result "1-0"]

1. d4 d5 2. Nf3 Nf6 3. g3 c6 1-0
`;

test('games and game notes are kept on the server: another device has them without importing', async ({ browser }) => {
  test.setTimeout(90_000);
  const user = newUser();
  const desktop = await device(browser, contexts, user);
  await createCourse(desktop, unique('Games'));
  await desktop.goto('/#/settings/accounts');
  await expect(desktop.getByTestId('accounts-intro')).toContainText('Your server downloads your games');
  await desktop.getByTestId('import-pgn-games').click();
  await desktop.getByTestId('pgn-games-text').fill(PGN);
  await expect(desktop.getByTestId('pgn-games-me')).toHaveValue('Me Myself');
  await desktop.getByTestId('pgn-games-import').click();
  const pgnCard = (p: typeof desktop) => p.locator('[data-testid="account"][data-site="pgn"]');
  await expect(pgnCard(desktop).getByTestId('account-status')).toContainText('2 games');

  // A note on a position of one game.
  await desktop.goto('/#/games');
  await desktop.getByTestId('game-row').filter({ hasText: 'Club Rival' }).getByTestId('view-game').click();
  const viewer = desktop.getByTestId('game-viewer');
  await viewer
    .getByTestId('game-note')
    .getByRole('button', { name: /what happened/i })
    .click();
  await viewer.getByTestId('note-textarea').fill('Noted on the desktop');
  await viewer.getByTestId('note-textarea').press('Escape');
  await expect(viewer.getByTestId('game-note')).toContainText('Noted on the desktop'); // saved
  await desktop.getByTestId('close-focus').click();
  await desktop.goto('/');
  await expect(desktop.getByTestId('sync-badge')).toHaveAttribute('data-status', 'synced', { timeout: 15_000 });

  const ipad = await device(browser, contexts, user);
  await ipad.goto('/#/settings/accounts');
  await expect(pgnCard(ipad).getByTestId('account-status')).toContainText('2 games');
  await ipad.goto('/#/games');
  await ipad.getByTestId('game-row').filter({ hasText: 'Club Rival' }).getByTestId('view-game').click();
  await expect(ipad.getByTestId('game-viewer').getByTestId('game-note')).toContainText('Noted on the desktop');
  await ipad.getByTestId('close-focus').click();

  // Removing one (over-the-board) game on the desktop removes it on the iPad at its next sync.
  await desktop.goto('/#/games');
  const club = desktop.locator('[data-testid="otb-event"][data-event="Club"]');
  await club.getByRole('button').first().click();
  await club.getByTestId('otb-game').filter({ hasText: 'Another' }).getByTestId('remove-game').click();
  await expect(club.getByTestId('otb-game')).toHaveCount(1);
  await expect(desktop.getByTestId('game-row')).toHaveCount(1);
  await ipad.reload();
  await expect(ipad.getByTestId('game-row')).toHaveCount(1, { timeout: 15_000 });
  await expect(ipad.getByTestId('game-row')).toContainText('Club Rival');

  // Removing the account on the iPad removes it on the desktop too.
  await ipad.goto('/#/settings/accounts');
  await pgnCard(ipad).getByRole('button', { name: 'Remove' }).click();
  await expect(pgnCard(ipad)).toHaveCount(0);
  await desktop.goto('/#/settings/accounts');
  await expect(pgnCard(desktop)).toHaveCount(0);
});

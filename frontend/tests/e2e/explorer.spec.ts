import { expect, test } from '@playwright/test';
import { newCourse, newMoveRow, play, row } from './helpers';

const AFTER_D4 = 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1';

test.beforeEach(async ({ page }) => {
  page.on('dialog', (d) => void d.accept());
  // Mock the explorer proxy: no token needed and no requests to Lichess from tests.
  await page.route('**/api/explorer?**', async (route) => {
    const fen = new URL(route.request().url()).searchParams.get('fen');
    const m = (san: string, n: number) => ({
      uci: '',
      san,
      white: Math.round(n * 0.4),
      draws: Math.round(n * 0.3),
      black: n - Math.round(n * 0.4) - Math.round(n * 0.3),
    });
    const body =
      fen === AFTER_D4
        ? {
            white: 372,
            draws: 279,
            black: 279,
            moves: [m('Nf6', 500), m('d5', 300), m('e6', 100), m('f5', 20), m('c5', 10)],
            opening: { eco: 'A40', name: "Queen's Pawn Game" },
          }
        : { white: 0, draws: 0, black: 0, moves: [] };
    await route.fulfill({ json: body });
  });
});

test('rows are sorted by explorer popularity, with gap rows for popular non-book moves', async ({ page }) => {
  await newCourse(page, 'Explorer', '1.d4');
  await play(newMoveRow(page).getByTestId('row-board'), ['f7f5', 'g1f3']);
  await newMoveRow(page).getByTestId('add-line').click();
  await play(newMoveRow(page).getByTestId('row-board'), ['d7d5', 'g1f3']);
  await newMoveRow(page).getByTestId('add-line').click();

  const sans = () =>
    page.locator('[data-testid="row"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-san')));
  // Book moves by popularity (d5 300 > f5 20), then gaps above 2% (Nf6, e6; c5 is ~1%).
  await expect.poll(sans).toEqual(['d5', 'f5', 'Nf6', 'e6']);
  await expect(row(page, 'Nf6').getByTestId('gap')).toBeVisible();
  await expect(row(page, 'd5').getByTestId('row-stats')).toContainText('300 games · 32%');
  await expect(page.getByTestId('opening')).toContainText("A40 · Queen's Pawn Game");

  // A gap row does not advance, but its move can be added to the course.
  await row(page, 'Nf6').getByTestId('row-header').click();
  await expect(page.getByTestId('breadcrumb')).not.toContainText('Nf6');
  await row(page, 'Nf6').getByTestId('add-line').click();
  await expect(row(page, 'Nf6').getByTestId('gap')).toHaveCount(0);
  await expect.poll(sans).toEqual(['Nf6', 'd5', 'f5', 'e6']);
});

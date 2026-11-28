/**
 * Every e2e test starts with the Lichess explorer and cloud eval mocked
 * (empty / not found), so tests never depend on a LICHESS_TOKEN in
 * .env.local or reach Lichess. A test's own page.route(...) for the same
 * URL is registered later and therefore takes precedence.
 */
import { test as base, expect } from '@playwright/test';

export const test = base.extend<{ mockLichess: void }>({
  mockLichess: [
    async ({ page }, use) => {
      await page.route('**/api/explorer?**', (r) => r.fulfill({ json: { white: 0, draws: 0, black: 0, moves: [] } }));
      await page.route('https://lichess.org/api/cloud-eval**', (r) => r.fulfill({ status: 404, json: {} }));
      await use();
    },
    { auto: true },
  ],
});

export { expect };

import { defineConfig, devices } from '@playwright/test';

const PORT = 5179; // Vite dev server: local-only mode
const SERVER_PORT = 8765; // FastAPI backend serving the production build: sync mode

const local = { testIgnore: /server\// };
const server = { testMatch: /server\/.*\.spec\.ts/ };
const serverUse = { baseURL: `http://localhost:${SERVER_PORT}`, serviceWorkers: 'block' as const };

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 30_000,
  fullyParallel: true,
  // Each test boots its own multi-threaded Stockfish; more workers starve each other of CPU.
  workers: 2,
  reporter: [['list']],
  use: { baseURL: `http://localhost:${PORT}`, trace: 'retain-on-failure' },
  projects: [
    {
      name: 'desktop-chromium',
      ...local,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 900 } },
    },
    { name: 'ipad-webkit', ...local, use: { ...devices['iPad Pro 11 landscape'] } },
    { name: 'server-chromium', ...server, use: { ...devices['Desktop Chrome'], ...serverUse } },
    { name: 'server-ipad-webkit', ...server, use: { ...devices['iPad Pro 11 landscape'], ...serverUse } },
  ],
  webServer: [
    {
      command: `npx vite --port ${PORT} --strictPort`,
      url: `http://localhost:${PORT}`,
      reuseExistingServer: !process.env.CI,
    },
    {
      // Fresh database (each test signs up its own users), the production build served by the backend.
      command:
        `npx vite build --logLevel warn && cd ../backend && rm -rf .e2e-data && ` +
        `DATA_DIR=.e2e-data STATIC_DIR=../frontend/dist SIGNUPS_PER_MINUTE=1000 GAMES_SYNC_HOURS=0 ` +
        `.venv/bin/uvicorn app.main:create_app --factory --port ${SERVER_PORT} --log-level warning`,
      url: `http://localhost:${SERVER_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 180_000,
    },
  ],
});

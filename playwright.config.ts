import { defineConfig, devices } from '@playwright/test';

/** Runs against `pnpm demo`, which has to be started first. */
export default defineConfig({
  testDir: 'tests/acceptance',
  timeout: 30_000,
  // The tests share the sample accounts, and one of them changes a password.
  workers: 1,
  use: {
    baseURL: 'http://localhost:4322',
    ignoreHTTPSErrors: true,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    // Safari only keeps the session with HTTPS, so the demo has a second address for it.
    {
      name: 'webkit',
      use: { ...devices['Desktop Safari'], baseURL: 'https://localhost:4323' },
    },
  ],
});

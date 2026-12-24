import { defineConfig, devices } from '@playwright/test';

/** Measures the renderer on its own page, on a real GPU, without the server. */
export default defineConfig({
  testDir: 'apps/web/src/dev/bench',
  workers: 1,
  use: { baseURL: 'http://127.0.0.1:4318' },
  webServer: {
    command: 'pnpm --filter @design-studio/web exec vite --host 127.0.0.1 --port 4318 --strictPort',
    url: 'http://127.0.0.1:4318/dev/bench',
    reuseExistingServer: true,
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: { args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] },
      },
    },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});

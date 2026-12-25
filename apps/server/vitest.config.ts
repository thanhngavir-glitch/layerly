import { defineConfig } from 'vitest/config';
// Shared computers that check pull requests are several times slower than a laptop.
// The settings of the app on this computer must not decide where the tests keep their files.
export default defineConfig({ test: { testTimeout: process.env.CI ? 30_000 : 5000, env: { STORAGE_DRIVER: 'local' }, exclude: ['**/node_modules/**', '**/dist/**'] } });

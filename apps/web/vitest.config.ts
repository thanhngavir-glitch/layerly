import { defineConfig } from 'vitest/config';
// Shared computers that check pull requests are several times slower than a laptop.
export default defineConfig({ test: { testTimeout: process.env.CI ? 30_000 : 5000, exclude: ['**/node_modules/**', '**/dist/**', '**/*.spec.ts'] } });

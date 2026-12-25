import { defineConfig } from 'vitest/config';

// Shared computers that check pull requests are several times slower than a laptop.
export default defineConfig({ test: { environment: 'node', include: ['src/**/*.test.ts'] } });

import { defineConfig } from 'vitest/config';

// Unit tests need nothing but Node.js. Integration tests need the local AWS emulator.
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['**/test/**/*.test.{ts,tsx}'],
          exclude: ['**/node_modules/**', '**/*.integration.test.ts', '**/*.recovery.test.ts'],
        },
      },
      {
        test: {
          name: 'integration',
          include: ['**/test/**/*.integration.test.ts'],
          exclude: ['**/node_modules/**'],
          testTimeout: 15_000,
          hookTimeout: 15_000,
        },
      },
      {
        // Kills real worker processes and waits for real timeouts, so it takes more than a minute.
        test: {
          name: 'recovery',
          include: ['**/test/**/*.recovery.test.ts'],
          exclude: ['**/node_modules/**'],
          testTimeout: 150_000,
          hookTimeout: 15_000,
        },
      },
    ],
  },
});

import { defineConfig } from 'vitest/config';

// Unit tests need nothing but Node.js. Integration tests need the local AWS emulator.
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['**/test/**/*.test.ts'],
          exclude: ['**/node_modules/**', '**/*.integration.test.ts'],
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
    ],
  },
});

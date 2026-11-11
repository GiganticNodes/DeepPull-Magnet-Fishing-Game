import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // The reproduction tests simulate a few thousand players.
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});

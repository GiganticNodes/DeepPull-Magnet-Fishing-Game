import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    // The end to end test optimizes generated GLB files with the Meshopt WASM codec.
    testTimeout: 60_000,
  },
});

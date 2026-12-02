import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    pool: 'forks',
    testTimeout: 15_000,
    // Rendering the full emoji and sticker sets in beforeAll can exceed 10 s on shared CI runners.
    hookTimeout: 60_000,
  },
});

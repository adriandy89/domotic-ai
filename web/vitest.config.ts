import { defineConfig } from 'vitest/config';

// Unit tests for pure logic only (no DOM, no Vite app plugins).
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});

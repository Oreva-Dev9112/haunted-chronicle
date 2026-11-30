import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

const alias = { '@core': fileURLToPath(new URL('./src/core', import.meta.url)) };
const E2E = 'tests/e2e/**';

export default defineConfig({
  resolve: { alias },
  test: {
    projects: [
      {
        // Unit and property tests. Environment comes from per-file docblocks (jsdom) or the node default.
        resolve: { alias },
        test: {
          name: 'unit',
          include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'tests/**/*.test.ts', 'tests/**/*.test.tsx'],
          exclude: ['**/node_modules/**', '**/dist/**', E2E],
        },
      },
      {
        // End-to-end tests: spawn the built CLI, so run one file at a time in a single fork.
        resolve: { alias },
        test: {
          name: 'e2e',
          include: [`${E2E}/*.test.ts`],
          environment: 'node',
          pool: 'forks',
          poolOptions: { forks: { singleFork: true } },
          sequence: { concurrent: false },
          testTimeout: 120_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});

import { defineConfig } from 'vitest/config';

// Only workspace tests run. The sample projects under fixtures/ have test files of their own.
export default defineConfig({
  test: {
    include: ['{packages,apps}/*/test/**/*.test.ts'],
  },
});

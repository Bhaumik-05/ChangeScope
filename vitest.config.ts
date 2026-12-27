import { defineConfig } from 'vitest/config';

// Only workspace tests run. The sample projects under fixtures/ have test files of their own.
//
// The app tests start the runner as a process, with a time limit for each test. They run after the
// package tests, because beside the engine's tests a start takes long enough to pass the limit.
const project = (name: string, groupOrder: number) => ({
  test: { name, include: [`${name}/*/test/**/*.test.ts`], sequence: { groupOrder } },
});

export default defineConfig({
  test: {
    projects: [project('packages', 0), project('apps', 1)],
  },
});

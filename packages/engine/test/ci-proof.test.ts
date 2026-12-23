import { expect, it } from 'vitest';

// F01 T1 proof only: this test fails on purpose to show that CI turns red. Never merge it.
it('fails on purpose', () => {
  expect(1).toBe(2);
});

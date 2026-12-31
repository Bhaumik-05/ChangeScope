import { expect, it } from 'vitest';
import { reportOfInput } from './helpers.ts';
import { compareSample, MARKER } from './sample.ts';

// F08 T10: AC20 (NFR-02).

it('has no source text and no signature (AC20)', { timeout: 60_000 }, async () => {
  const input = await compareSample();
  const report = reportOfInput(input);
  const names = report.headEntities.map(({ qualifiedName }) => qualifiedName);

  // What the report leaves out is there: the texts of the calls and the signatures.
  const { entities, unresolvedReferences } = input.head.index;
  expect(unresolvedReferences.some(({ expression }) => expression.text.includes(MARKER))).toBe(
    true,
  );
  expect(entities.find(({ name }) => name === 'user')?.signature).toBeDefined();
  expect(names).toEqual(expect.arrayContaining(['one', 'two', 'user', 'Page', 'Cart.save']));
  expect(report.unresolvedReferences.length).toBeGreaterThan(0);

  expect(JSON.stringify(report)).not.toContain(MARKER);
  for (const entity of [...report.baseEntities, ...report.headEntities]) {
    expect(entity).not.toHaveProperty('signature');
  }
});

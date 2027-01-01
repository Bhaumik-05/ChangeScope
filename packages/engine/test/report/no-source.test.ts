import { expect, it } from 'vitest';
import { reportOfInput } from './helpers.ts';
import { compareSample, MARKER, testedSample } from './sample.ts';

// F08 T10: AC20 (NFR-02). F09 T10: AC20, the lists of tests. Every list is worked out by hand.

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

it('lists the tests with known entities and without source text (F09 AC20)', {
  timeout: 60_000,
}, async () => {
  const input = await testedSample();
  const report = reportOfInput(input);
  const names = new Map(
    [...report.baseEntities, ...report.headEntities].map(({ id, qualifiedName }) => [
      id,
      `${id.startsWith(report.headSha) ? 'head' : 'base'} ${qualifiedName}`,
    ]),
  );
  const named = (id: string) => names.get(id) ?? `missing: ${id}`;

  expect(report.testFiles.map(({ path }) => path)).toEqual([
    'a.it.js',
    'b.test.js',
    'c.test.js',
    'd.test.js',
  ]);
  expect(
    report.testMappings.map(({ testPath, entityId }) => `${testPath}: ${named(entityId)}`).sort(),
  ).toEqual([
    'a.it.js: base gone',
    'a.it.js: head one',
    'a.it.js: head two',
    'b.test.js: head caller',
    'c.test.js: head two',
  ]);
  expect(
    report.testRecommendations.map((each) => [each.rank, each.testPath, each.distance]),
  ).toEqual([
    [1, 'a.it.js', 0],
    [2, 'b.test.js', 1],
    [3, 'c.test.js', 1],
  ]);
  expect(report.entitiesWithoutTests.map(named).sort()).toEqual([
    'head Cart.save',
    'head Order.save',
    'head alone',
    'head other',
  ]);

  const relevant = new Set([
    ...report.changedEntities.flatMap(({ baseId, headId }) => [baseId, headId]),
    ...report.impacts.map(({ entityId }) => entityId),
  ]);
  for (const { entityId } of report.testMappings) expect(relevant).toContain(entityId);
  for (const { entityId } of report.testRecommendations) expect(names.has(entityId)).toBe(true);

  // Each limitation that F09 words itself is there.
  const codes = report.limitations.map(({ code }) => code);
  for (const code of [
    'TEST_CONFIG_NOT_READ',
    'POSSIBLE_TESTS_NOT_FOLLOWED',
    'UNSUPPORTED_TEST_FRAMEWORK',
  ]) {
    expect(codes).toContain(code);
  }
  for (const path of ['a.it.js', 'd.test.js', 'jest.config.js', 'jest.config.unit.js']) {
    expect(input.head.texts.get(path)).toContain(MARKER);
  }
  expect(JSON.stringify(report)).not.toContain(MARKER);
});

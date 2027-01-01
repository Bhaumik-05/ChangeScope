import { fileURLToPath } from 'node:url';
import { buildFixtureRepo } from '@cs/fixtures-tools';
import { describe, expect, it } from 'vitest';
import { ENGINE_VERSION } from '../../src/index.ts';
import { linked } from '../impact/helpers.ts';
import { pointsByCode } from '../score/helpers.ts';
import { reportOf, reportOfInput } from './helpers.ts';

// F08 T4: a report from end to end (AC2, AC13, AC18). The expected numbers are those of the
// "mern-orders" table of the spec and the text below it, both worked out by hand.

const notAnalyzed = {
  code: 'TESTS_NOT_ANALYZED',
  message: expect.stringMatching(/test recommendation is not available/i),
};
const noTests = {
  testMappings: [],
  testRecommendations: [],
  entitiesWithoutTests: [],
};

it('reports the real mern-orders (AC2, AC13, AC18)', { timeout: 60_000 }, async () => {
  const fixture = fileURLToPath(new URL('../../../../fixtures/mern-orders/', import.meta.url));
  const repo = buildFixtureRepo(fixture);
  try {
    const report = await reportOf(repo.path, repo.baseSha, repo.headSha);

    expect(report).toMatchObject({
      requestedBaseSha: repo.baseSha,
      effectiveBaseSha: repo.baseSha,
      headSha: repo.headSha,
      engineVersion: ENGINE_VERSION,
      structuralImpactScore: 24.05,
      heuristicRiskScore: 12.03,
    });
    expect(pointsByCode(report.scoreFactors)).toEqual({
      AFFECTED_ENTITIES: [4, 2.8],
      DIRECT_DEPENDENTS: [1, 1.25],
      IMPACT_DISTANCE: [4, 13.33],
      LAYERS_REACHED: [1, 6.67],
      STRUCTURAL_IMPACT: [24.05, 12.03],
      CHANGED_INTERFACES: [0, 0],
      ADDED_COMPLEXITY: [0, 0],
      DEPENDENCY_CYCLE: [0, 0],
    });

    const src = 'server|server/src';
    const schema = `${src}/models/order.ts|variable|OrderSchema`;
    const entities = [
      `${src}/app.ts|file|app.ts`,
      `${src}/controllers/orders.ts|function|createOrder`,
      `${src}/models/order.ts|variable|Order`,
      schema,
      `${src}/routes/orders.ts|file|orders.ts`,
    ];
    expect(report.changedEntities.map(({ key }) => key)).toEqual([schema]);
    expect(report.impacts.map(({ revision, distance }) => `${revision} ${distance}`)).toEqual([
      ...['base 1', 'base 2', 'base 3', 'base 4'],
      ...['head 1', 'head 2', 'head 3', 'head 4'],
    ]);
    expect(report.baseEntities.map(({ id }) => id)).toEqual(
      entities.map((key) => `${repo.baseSha}:${key}`),
    );
    expect(report.headEntities.map(({ id }) => id)).toEqual(
      entities.map((key) => `${repo.headSha}:${key}`),
    );
    expect(report.unresolvedReferences).toEqual([]);
    expect(report).toMatchObject(noTests);
    // F09 AC2: both import `vitest`.
    expect(report.testFiles).toEqual([
      { path: 'client/test/Checkout.test.tsx', framework: 'vitest', package: 'client' },
      { path: 'server/test/orders.test.ts', framework: 'vitest', package: 'server' },
    ]);
    expect(report.limitations).toEqual([notAnalyzed]);
  } finally {
    repo.remove();
  }
});

describe('a report of graphs written by hand', () => {
  it('says that tests are not analyzed when nothing changed too (AC13, AC18)', () => {
    for (const changed of [[], ['s']]) {
      const report = reportOfInput(linked(['user -> s'], changed));

      expect(report.changedEntities).toHaveLength(changed.length);
      expect(report).toMatchObject(noTests);
      expect(report.limitations).toEqual([notAnalyzed]);
    }
  });

  it('fails with INVALID_STAGE_OUTPUT when a stage gives what the contract does not allow', () => {
    const input = linked(['user -> s'], ['s']);
    for (const each of input.changes.changedEntities) each.detailKinds = [''];

    expect(() => reportOfInput(input)).toThrowError(
      expect.objectContaining({
        code: 'INVALID_STAGE_OUTPUT',
        message: expect.stringContaining('changedEntities.0.detailKinds.0'),
      }),
    );
  });
});

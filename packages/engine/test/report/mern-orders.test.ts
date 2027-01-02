import { fileURLToPath } from 'node:url';
import { buildFixtureRepo } from '@cs/fixtures-tools';
import { describe, expect, it } from 'vitest';
import { ENGINE_VERSION } from '../../src/index.ts';
import { linked } from '../impact/helpers.ts';
import { pointsByCode } from '../score/helpers.ts';
import { reportOf, reportOfInput } from './helpers.ts';

// F08 T4: a report from end to end (AC2, AC13, AC18). The expected numbers are those of the
// "mern-orders" table of the spec and the text below it, both worked out by hand. Until all of F11
// is built they differ: the changed schema already counts as an interface, 1 ÷ 5 × 0.20 × 100 = 4.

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
      structuralImpactScore: 20.02,
      heuristicRiskScore: 14.01,
    });
    expect(pointsByCode(report.scoreFactors)).toEqual({
      AFFECTED_ENTITIES: [3, 2.1],
      DIRECT_DEPENDENTS: [1, 1.25],
      IMPACT_DISTANCE: [3, 10],
      LAYERS_REACHED: [1, 6.67],
      STRUCTURAL_IMPACT: [20.02, 10.01],
      CHANGED_INTERFACES: [1, 4],
      ADDED_COMPLEXITY: [0, 0],
      DEPENDENCY_CYCLE: [0, 0],
    });

    const src = 'server|server/src';
    const schema = `${src}/models/order.ts|schema|OrderSchema`;
    const entities = [
      `${src}/controllers/orders.ts|function|createOrder`,
      `${src}/models/order.ts|model|Order`,
      schema,
      `${src}/routes/orders.ts|endpoint|POST /api/orders`,
    ];
    expect(report.changedEntities.map(({ key }) => key)).toEqual([schema]);
    expect(report.impacts.map(({ revision, distance }) => `${revision} ${distance}`)).toEqual([
      ...['base 1', 'base 2', 'base 3'],
      ...['head 1', 'head 2', 'head 3'],
    ]);
    expect(report.baseEntities.map(({ id }) => id)).toEqual(
      entities.map((key) => `${repo.baseSha}:${key}`),
    );
    expect(report.headEntities.map(({ id }) => id)).toEqual(
      entities.map((key) => `${repo.headSha}:${key}`),
    );
    expect(report.unresolvedReferences).toEqual([]);
    // The lists of tests are in tests/mern-orders.test.ts (F09 AC2).
    // No test requests the endpoint until T24.
    expect(report.limitations.map(({ code }) => code)).toEqual(['NO_MATCHING_TEST']);
  } finally {
    repo.remove();
  }
});

describe('a report of graphs written by hand', () => {
  it('explains a missing recommendation only when something changed (AC13, AC18)', () => {
    for (const changed of [[], ['s']]) {
      const report = reportOfInput(linked(['user -> s'], changed));

      expect(report.changedEntities).toHaveLength(changed.length);
      expect(report.limitations.map(({ code }) => code)).toEqual(
        changed.length === 0 ? [] : ['NO_TEST_FILES'],
      );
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

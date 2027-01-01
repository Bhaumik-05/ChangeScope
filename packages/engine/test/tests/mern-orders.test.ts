import { fileURLToPath } from 'node:url';
import type { Dependency, TestFile } from '@cs/contracts';
import { buildFixtureRepo } from '@cs/fixtures-tools';
import { describe, expect, it } from 'vitest';
import { assembleIndex } from '../../src/index.ts';
import {
  BASE_SHA,
  HEAD_SHA,
  type Revision,
  readExpected,
  stagesFromExpected,
} from '../helpers/from-expected.ts';
import { comparisonOf } from '../impact/helpers.ts';
import { reportOf, reportOfInput } from '../report/helpers.ts';

// F09 T3: AC1 and AC2. The expected rows are those of "mern-orders" in the spec, worked out by hand.

const checkoutTest = 'client/test/Checkout.test.tsx';
const ordersTest = 'server/test/orders.test.ts';
const testFiles: TestFile[] = [
  { path: checkoutTest, framework: 'vitest', package: 'client' },
  { path: ordersTest, framework: 'vitest', package: 'server' },
];
const app = 'server|server/src/app.ts|file|app.ts';
const endpoint = 'server|server/src/routes/orders.ts|endpoint|POST /api/orders';
const checkout = 'client|client/src/Checkout.tsx|component|Checkout';
const schema = 'server|server/src/models/order.ts|schema|OrderSchema';

const range = (line: number) => ({ startLine: line, startColumn: 3, endLine: line, endColumn: 9 });

describe('the hand-written graphs of mern-orders (AC1)', () => {
  const expected = readExpected();

  /** A revision with the ranges and the JSX rule that `expected.json` does not hold. */
  function indexOf(revision: Revision, sha: string, withRequest: boolean) {
    const stages = stagesFromExpected(revision, expected);
    const request: Dependency = {
      sourceId: `${sha}:server|${ordersTest}|file|orders.test.ts`,
      targetId: `${sha}:${endpoint}`,
      type: 'REQUESTS',
      status: 'inferred',
      rule: 'http-literal',
      // Not sorted: the first use is the evidence.
      evidence: [range(9), range(7)],
    };
    const resolvers = stages.resolvers.map((resolver) => ({
      ...resolver,
      dependencies: [
        ...resolver.dependencies.map((link) =>
          link.targetId === `${sha}:${checkout}` && link.sourceId.includes(checkoutTest)
            ? { ...link, rule: 'jsx', evidence: [range(6)] }
            : { ...link, evidence: [range(1)] },
        ),
        ...(withRequest ? [request] : []),
      ],
    }));
    return assembleIndex({ ...stages, resolvers });
  }

  const reportWith = (withRequest: boolean) => {
    const input = comparisonOf(
      indexOf('base', BASE_SHA, withRequest),
      indexOf('head', HEAD_SHA, withRequest),
      [
        {
          key: schema,
          changeKind: 'modified',
          detailKinds: ['schema'],
          baseId: `${BASE_SHA}:${schema}`,
          headId: `${HEAD_SHA}:${schema}`,
        },
      ],
    );
    return reportOfInput({
      ...input,
      base: { ...input.base, testFiles },
      head: { ...input.head, testFiles },
    });
  };

  const ofCheckout = {
    testPath: checkoutTest,
    distance: 5,
    status: 'inferred',
    entityId: `${HEAD_SHA}:${checkout}`,
    reason: 'Renders Checkout, which depends on the changed OrderSchema at distance 5 (inferred).',
  };

  it('ranks each test file once, with a reason', () => {
    const report = reportWith(true);

    expect(report.testFiles).toEqual(testFiles);
    expect(report.testMappings).toEqual([
      {
        testPath: checkoutTest,
        entityId: `${HEAD_SHA}:${checkout}`,
        evidence: range(6),
        status: 'resolved',
      },
      {
        testPath: ordersTest,
        entityId: `${HEAD_SHA}:${endpoint}`,
        evidence: range(7),
        status: 'inferred',
      },
    ]);
    expect(report.testRecommendations).toEqual([
      {
        testPath: ordersTest,
        rank: 1,
        distance: 3,
        status: 'inferred',
        entityId: `${HEAD_SHA}:${endpoint}`,
        reason:
          'Requests POST /api/orders, which depends on the changed OrderSchema at distance 3 (inferred).',
      },
      { ...ofCheckout, rank: 2 },
    ]);
    expect(report.entitiesWithoutTests).toEqual([
      `${HEAD_SHA}:client|client/index.html|document|index.html`,
      `${HEAD_SHA}:client|client/src/main.jsx|file|main.jsx`,
    ]);
    expect(report.limitations).toEqual([]);
    expect(report.testRecommendations.map(({ testPath }) => testPath).sort()).toEqual(
      expected.recommendedTests,
    );
  });

  it('does not recommend orders.test.ts without its request', () => {
    const report = reportWith(false);

    expect(report.testRecommendations).toEqual([{ ...ofCheckout, rank: 1 }]);
    expect(report.testMappings.map(({ testPath }) => testPath)).toEqual([checkoutTest]);
  });
});

it('recommends the server test of the real mern-orders (AC2)', { timeout: 60_000 }, async () => {
  const fixture = fileURLToPath(new URL('../../../../fixtures/mern-orders/', import.meta.url));
  const repo = buildFixtureRepo(fixture);
  try {
    const report = await reportOf(repo.path, repo.baseSha, repo.headSha);
    const entityId = `${repo.headSha}:${app}`;

    expect(report.testFiles).toEqual(testFiles);
    expect(report.testMappings).toEqual([
      {
        testPath: ordersTest,
        entityId,
        // import { app } from '../src/app.ts'
        evidence: { startLine: 3, startColumn: 1, endLine: 3, endColumn: 36 },
        status: 'resolved',
      },
    ]);
    expect(report.testRecommendations).toEqual([
      {
        testPath: ordersTest,
        rank: 1,
        distance: 4,
        status: 'resolved',
        entityId,
        reason:
          'Imports server/src/app.ts, which depends on the changed OrderSchema at distance 4.',
      },
    ]);
    expect(report.entitiesWithoutTests).toEqual([]);
    expect(report.limitations).toEqual([]);
  } finally {
    repo.remove();
  }
});

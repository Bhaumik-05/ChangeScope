import { fileURLToPath } from 'node:url';
import type { Dependency, Impact } from '@cs/contracts';
import { buildFixtureRepo } from '@cs/fixtures-tools';
import { describe, expect, it } from 'vitest';
import { assembleIndex, compareRevisions } from '../../src/index.ts';
import {
  BASE_SHA,
  HEAD_SHA,
  type Revision,
  readExpected,
  stagesFromExpected,
} from '../helpers/from-expected.ts';
import { analyze, comparisonOf } from './helpers.ts';

// F07 T3: AC1 and AC2. The expected rows are those of expected.json and of the "mern-orders" table
// of the spec, both worked out by hand.

const app = 'server|server/src/app.ts|file|app.ts';
const routes = 'server|server/src/routes/orders.ts|file|orders.ts';
const endpoint = 'server|server/src/routes/orders.ts|endpoint|POST /api/orders';
const createOrder = 'server|server/src/controllers/orders.ts|function|createOrder';
const placeOrder = 'client|client/src/api.ts|function|placeOrder';
const checkout = 'client|client/src/Checkout.tsx|component|Checkout';
const model = (kind: string, name: string) => `server|server/src/models/order.ts|${kind}|${name}`;

const keyOf = (id: string) => id.slice(id.indexOf(':') + 1);

describe('the hand-written graphs of mern-orders (AC1)', () => {
  const expected = readExpected();
  const shas = { base: BASE_SHA, head: HEAD_SHA };
  const range = (line: number) => ({
    startLine: line,
    startColumn: 1,
    endLine: line,
    endColumn: 9,
  });

  /** The index of a revision, where each link has a rule and a range of its own. */
  function indexOf(revision: Revision) {
    const stages = stagesFromExpected(revision, expected);
    const resolvers = stages.resolvers.map((resolver) => ({
      ...resolver,
      dependencies: resolver.dependencies.map((d, i) => ({
        ...d,
        rule: `rule-${revision}-${i}`,
        evidence: [range(i + 1), range(i + 101)],
      })),
    }));
    return assembleIndex({ ...stages, resolvers });
  }

  const schema = model('schema', 'OrderSchema');
  const base = indexOf('base');
  const head = indexOf('head');
  const { impacts, limitations } = analyze(
    comparisonOf(base, head, [
      {
        key: schema,
        changeKind: 'modified',
        detailKinds: ['schema'],
        baseId: `${BASE_SHA}:${schema}`,
        headId: `${HEAD_SHA}:${schema}`,
      },
    ]),
  );

  it('gives exactly the 14 impacts of expected.json, base first and then by distance', () => {
    expect(expected.impacts).toHaveLength(14);
    expect(
      impacts.map(({ entityId, revision, distance, inferred }) => ({
        key: keyOf(entityId),
        revision,
        distance,
        inferred,
      })),
    ).toEqual(expected.impacts);
    for (const { revision, causedBy, truncated } of impacts) {
      expect(causedBy).toEqual([`${shas[revision]}:${schema}`]);
      expect(truncated).toBe(false);
    }
    expect(limitations).toEqual([]);
  });

  it.each([
    ['base', base],
    ['head', head],
  ] as const)('shows each link of the path of Checkout in %s as it is', (revision, index) => {
    const id = (key: string) => `${shas[revision]}:${key}`;
    const link = (type: string, source: string, target: string) =>
      index.dependencies.find(
        (d) => d.type === type && d.sourceId === id(source) && d.targetId === id(target),
      );
    const path: (Dependency | undefined)[] = [
      link('USES_SCHEMA', model('model', 'Order'), schema),
      link('WRITES', createOrder, model('model', 'Order')),
      link('HANDLED_BY', endpoint, createOrder),
      link('REQUESTS', placeOrder, endpoint),
      link('CALLS', checkout, placeOrder),
    ];
    const found = impacts.find((i) => i.entityId === id(checkout) && i.revision === revision);

    expect(path).not.toContain(undefined);
    expect(found?.evidencePath.steps).toEqual(path);
  });
});

it('gives the four impacts of the real mern-orders (AC2)', { timeout: 60_000 }, async () => {
  const fixture = fileURLToPath(new URL('../../../../fixtures/mern-orders/', import.meta.url));
  const repo = buildFixtureRepo(fixture);
  try {
    const { impacts, limitations } = analyze(
      await compareRevisions(repo.path, repo.baseSha, repo.headSha),
    );

    /** `schemaLine` is where `OrderSchema` is used, which the field added in head moves. */
    const rows = (revision: Revision, sha: string, schemaLine: number) => {
      const steps = [
        `REFERENCES ${model('variable', 'Order')} @ ${schemaLine}`,
        `REFERENCES ${createOrder} @ 5`,
        `REFERENCES ${routes} @ 6`,
        `IMPORTS ${app} @ 2`,
      ];
      return [model('variable', 'Order'), createOrder, routes, app].map((key, i) => ({
        key,
        revision,
        distance: i + 1,
        inferred: false,
        truncated: false,
        causedBy: [`${sha}:${model('variable', 'OrderSchema')}`],
        steps: steps.slice(0, i + 1),
      }));
    };
    const written = ({ evidencePath, entityId, revisionSha: _, ...impact }: Impact) => ({
      key: keyOf(entityId),
      ...impact,
      steps: evidencePath.steps.map(
        (s) => `${s.type} ${keyOf(s.sourceId)} @ ${s.evidence.map((e) => e.startLine)}`,
      ),
    });

    expect(impacts.map(written)).toEqual([
      ...rows('base', repo.baseSha, 13),
      ...rows('head', repo.headSha, 14),
    ]);
    expect(limitations).toEqual([]);
  } finally {
    repo.remove();
  }
});

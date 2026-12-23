import { existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ExpectedResultSchema } from '../src/index.ts';

// AC15: the hand-written answer for mern-orders is well formed and agrees with the fixture.

const fixture = new URL('../../../fixtures/mern-orders/', import.meta.url);
const read = () =>
  ExpectedResultSchema.parse(JSON.parse(readFileSync(new URL('expected.json', fixture), 'utf8')));

const schema = 'server|server/src/models/order.ts|schema|OrderSchema';
const path = [
  'server|server/src/models/order.ts|model|Order',
  'server|server/src/controllers/orders.ts|function|createOrder',
  'server|server/src/routes/orders.ts|endpoint|POST /api/orders',
  'client|client/src/api.ts|function|placeOrder',
  'client|client/src/Checkout.tsx|component|Checkout',
];
const decoy = 'warehouse|warehouse/src/queue.ts|';

describe('mern-orders/expected.json', () => {
  it.each(['base', 'head'] as const)('names only what exists in %s', (revision) => {
    const { entities } = read()[revision];

    expect(new Set(entities).size).toBe(entities.length);
    for (const key of entities) {
      const [, file = '', kind] = key.split('|');
      const onDisk = fileURLToPath(new URL(`${revision}/${file}`, fixture));
      expect(existsSync(onDisk), key).toBe(true);
      expect(statSync(onDisk).isDirectory(), key).toBe(kind === 'package');
    }
  });

  it('names only listed entities in dependencies, changes and impacts', () => {
    const expected = read();
    const listed = { base: new Set(expected.base.entities), head: new Set(expected.head.entities) };

    for (const revision of ['base', 'head'] as const) {
      for (const { source, target } of expected[revision].dependencies) {
        expect(listed[revision]).toContain(source);
        expect(listed[revision]).toContain(target);
      }
    }
    for (const { key } of expected.changedEntities) {
      expect(listed.base.has(key) || listed.head.has(key), key).toBe(true);
    }
    for (const { key, revision } of expected.impacts) {
      expect(listed[revision]).toContain(key);
    }
  });

  it.each(['base', 'head'] as const)('holds the SRS 3.4 path in %s', (revision) => {
    const expected = read();
    const impacts = expected.impacts.filter((impact) => impact.revision === revision);

    expect(expected.changedEntities.map((change) => change.key)).toContain(schema);
    path.forEach((key, i) => {
      expect(impacts).toContainEqual({ key, revision, distance: i + 1, inferred: i >= 3 });
    });
  });

  it('recommends both tests and leaves the decoy alone', () => {
    const expected = read();
    const touched = [
      ...expected.base.dependencies.flatMap((d) => [d.source, d.target]),
      ...expected.head.dependencies.flatMap((d) => [d.source, d.target]),
      ...expected.impacts.map((impact) => impact.key),
    ];

    expect(expected.recommendedTests).toContain('server/test/orders.test.ts');
    expect(expected.recommendedTests).toContain('client/test/Checkout.test.tsx');
    expect(touched.filter((key) => key.startsWith(decoy))).toEqual([]);
  });
});

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { RepositoryIndexSchema } from '@cs/contracts';
import { buildFixtureRepo, ExpectedResultSchema, type FixtureRepo } from '@cs/fixtures-tools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { main } from '../src/main.ts';

// F05 AC16 on the main sample project. The `pnpm` wiring is covered by index.test.ts.

const fixture = fileURLToPath(new URL('../../../fixtures/mern-orders/', import.meta.url));

// The differences from expected.json until F10 and F11 ship, written by hand from the table in the
// F05 spec, "Part B". They are the same for base and head.
const DOCUMENT = 'client|client/index.html|document|index.html';
const PLACE_ORDER = 'client|client/src/api.ts|function|placeOrder';
const CREATE_ORDER = 'server|server/src/controllers/orders.ts|function|createOrder';
const ENDPOINT = 'server|server/src/routes/orders.ts|endpoint|POST /api/orders';
const ROUTES_FILE = 'server|server/src/routes/orders.ts|file|orders.ts';
const MODEL = 'server|server/src/models/order.ts|model|Order';
const SCHEMA = 'server|server/src/models/order.ts|schema|OrderSchema';
const ORDER = 'server|server/src/models/order.ts|variable|Order';
const ORDER_SCHEMA = 'server|server/src/models/order.ts|variable|OrderSchema';

/** `endpoint`, `schema` and `model` entities (F11). */
const missingKeys = [ENDPOINT, MODEL, SCHEMA];
/** F03 makes variables of the schema and the model until F11 does. */
const extraKeys = [ORDER, ORDER_SCHEMA];

const missingRows = [
  // F10
  `${DOCUMENT} LOADS_SCRIPT client|client/src/main.jsx|file|main.jsx resolved`,
  `${DOCUMENT} LOADS_STYLE client|client/src/styles.css|file|styles.css resolved`,
  `${DOCUMENT} USES_STYLE client|client/src/styles.css|selector|.banner inferred`,
  // F11
  `${PLACE_ORDER} REQUESTS ${ENDPOINT} inferred`,
  `${ENDPOINT} HANDLED_BY ${CREATE_ORDER} resolved`,
  `${CREATE_ORDER} WRITES ${MODEL} resolved`,
  `${MODEL} USES_SCHEMA ${SCHEMA} resolved`,
];
/** F04 links that F11 will replace. */
const extraRows = [
  `${ROUTES_FILE} REFERENCES ${CREATE_ORDER} resolved`,
  `${CREATE_ORDER} REFERENCES ${ORDER} resolved`,
  `${ORDER} REFERENCES ${ORDER_SCHEMA} resolved`,
];

const without = (all: string[], others: string[]) => all.filter((x) => !others.includes(x)).sort();

let repo: FixtureRepo;

beforeAll(() => {
  repo = buildFixtureRepo(fixture);
});

afterAll(() => {
  repo?.remove();
});

describe('runner index on mern-orders (AC16)', () => {
  it.each(['base', 'head'] as const)(
    'differs from expected.json only as the spec states, at %s',
    { timeout: 30_000 },
    async (revision) => {
      const expected = ExpectedResultSchema.parse(
        JSON.parse(readFileSync(`${fixture}expected.json`, 'utf8')),
      )[revision];
      const sha = revision === 'base' ? repo.baseSha : repo.headSha;

      const result = await main(['index', repo.path, '--ref', sha]);

      expect(result.exitCode, result.stderr).toBe(0);
      const index = RepositoryIndexSchema.parse(JSON.parse(result.stdout));
      expect(index.commitSha).toBe(sha);
      expect(index.diagnostics.map((d) => d.code)).not.toContain('NOT_IMPLEMENTED');

      const keys = index.entities.map((e) => e.key);
      expect(without(expected.entities, keys)).toEqual([...missingKeys].sort());
      expect(without(keys, expected.entities)).toEqual([...extraKeys].sort());

      const keyOf = (id: string) => id.slice(sha.length + 1);
      const rows = index.dependencies.map(
        (d) => `${keyOf(d.sourceId)} ${d.type} ${keyOf(d.targetId)} ${d.status}`,
      );
      const wanted = expected.dependencies.map(
        (d) => `${d.source} ${d.type} ${d.target} ${d.status}`,
      );
      expect(without(wanted, rows)).toEqual([...missingRows].sort());
      expect(without(rows, wanted)).toEqual([...extraRows].sort());
    },
  );
});

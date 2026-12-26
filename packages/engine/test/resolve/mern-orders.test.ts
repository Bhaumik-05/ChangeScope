import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { ParseFile } from '../../src/index.ts';
import { resolve } from './helpers.ts';

// F04 AC1: the JavaScript and TypeScript links of `mern-orders`. The rows come from the
// hand-written expected.json and the spec; each evidence range is read off the fixture by hand.

const fixture = fileURLToPath(new URL('../../../../fixtures/mern-orders/', import.meta.url));
const folders = ['client', 'server', 'warehouse'];

function filesOf(revision: string): ParseFile[] {
  const root = join(fixture, revision);
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .map((found) => found.replaceAll('\\', '/'))
    .filter((path) => /\.(js|jsx|ts|tsx|html|css)$/.test(path))
    .map((path) => ({
      path,
      package: path.split('/')[0] ?? '.',
      layer: 'unclassified',
      fileType: path.split('.').pop() ?? '',
      text: readFileSync(join(root, path), 'utf8'),
    }));
}

/** The `package.json` files, which say what is external. */
function configsOf(revision: string): Record<string, string> {
  return Object.fromEntries(
    folders.map((folder) => [
      `${folder}/package.json`,
      readFileSync(join(fixture, revision, folder, 'package.json'), 'utf8'),
    ]),
  );
}

const checkout = 'client|client/src/Checkout.tsx';
const api = 'client|client/src/api.ts';
const main = 'client|client/src/main.jsx';
const checkoutTest = 'client|client/test/Checkout.test.tsx';
const app = 'server|server/src/app.ts';
const controllers = 'server|server/src/controllers/orders.ts';
const models = 'server|server/src/models/order.ts';
const routes = 'server|server/src/routes/orders.ts';
const serverTest = 'server|server/test/orders.test.ts';

const imports = (from: string, fromName: string, to: string, toName: string, at: string) =>
  `IMPORTS ${from}|file|${fromName} -> ${to}|file|${toName} import @ ${at}`;

/** `orderLine` is where `Order` is declared, which a field added above it moves. */
const evidence = (orderLine: number) =>
  [
    imports(
      checkout,
      'Checkout.tsx',
      api,
      'api.ts',
      "1:import { type OrderItem, placeOrder } from './api.ts'",
    ),
    imports(
      checkout,
      'Checkout.tsx',
      'client|client/src/format.js',
      'format.js',
      "2:import { formatTotal } from './format.js'",
    ),
    imports(
      main,
      'main.jsx',
      checkout,
      'Checkout.tsx',
      "2:import { Checkout } from './Checkout.tsx'",
    ),
    imports(
      checkoutTest,
      'Checkout.test.tsx',
      checkout,
      'Checkout.tsx',
      "3:import { Checkout } from '../src/Checkout.tsx'",
    ),
    imports(
      app,
      'app.ts',
      routes,
      'orders.ts',
      "2:import { ordersRouter } from './routes/orders.ts'",
    ),
    imports(
      controllers,
      'orders.ts',
      models,
      'order.ts',
      "2:import { Order } from '../models/order.ts'",
    ),
    imports(
      routes,
      'orders.ts',
      controllers,
      'orders.ts',
      "2:import { createOrder } from '../controllers/orders.ts'",
    ),
    imports(serverTest, 'orders.test.ts', app, 'app.ts', "3:import { app } from '../src/app.ts'"),
    `CALLS ${checkout}|component|Checkout -> client|client/src/format.js|function|formatTotal call @ 7:formatTotal(items)`,
    `CALLS ${checkout}|component|Checkout -> ${api}|function|placeOrder call @ 8:placeOrder(items)`,
    `REFERENCES ${checkout}|component|Checkout -> ${api}|interface|OrderItem reference @ 4:OrderItem`,
    `REFERENCES ${api}|function|placeOrder -> ${api}|interface|OrderItem reference @ 7:OrderItem`,
    `REFERENCES ${main}|file|main.jsx -> ${checkout}|component|Checkout jsx @ 6:<Checkout items={items} />`,
    `REFERENCES ${main}|file|main.jsx -> ${main}|variable|items reference @ 6:items`,
    `REFERENCES ${checkoutTest}|file|Checkout.test.tsx -> ${checkout}|component|Checkout jsx @ 6:<Checkout items={[{ sku: 'tea', quantity: 2, price: 4 }]} />`,
    `REFERENCES ${app}|file|app.ts -> ${app}|variable|app reference @ 6:app`,
    `REFERENCES ${app}|file|app.ts -> ${app}|variable|app reference @ 7:app`,
    `REFERENCES ${app}|file|app.ts -> ${routes}|variable|ordersRouter reference @ 7:ordersRouter`,
    `REFERENCES ${controllers}|function|createOrder -> ${models}|variable|Order reference @ 5:Order`,
    `REFERENCES ${models}|variable|Order -> ${models}|variable|OrderSchema reference @ ${orderLine}:OrderSchema`,
    `REFERENCES ${routes}|file|orders.ts -> ${routes}|variable|ordersRouter reference @ 6:ordersRouter`,
    `REFERENCES ${routes}|file|orders.ts -> ${controllers}|function|createOrder reference @ 6:createOrder`,
    `REFERENCES ${serverTest}|file|orders.test.ts -> ${app}|variable|app reference @ 6:app`,
  ].sort();

/** The three links that exist only until F11 (F04 spec, "mern-orders"). */
const untilF11 = [
  [`${routes}|file|orders.ts`, `${controllers}|function|createOrder`],
  [`${controllers}|function|createOrder`, `${models}|variable|Order`],
  [`${models}|variable|Order`, `${models}|variable|OrderSchema`],
].map(([source, target]) => `${source} ${target} REFERENCES resolved`);

const expected = JSON.parse(readFileSync(join(fixture, 'expected.json'), 'utf8')) as Record<
  'base' | 'head',
  { dependencies: { source: string; target: string; type: string; status: string }[] }
>;
const ownedByF04 = new Set(['IMPORTS', 'CALLS', 'REFERENCES', 'RENDERS', 'USES_HOOK']);

describe.each([
  ['base', 13],
  ['head', 14],
] as const)('mern-orders %s (AC1)', (revision, orderLine) => {
  const resolved = resolve(filesOf(revision), folders, { configs: configsOf(revision) });

  it('has the rows of expected.json that F04 owns, and three until F11', async () => {
    const { output, entities } = await resolved;
    const key = (id: string) => entities.get(id)?.key;
    const rows = new Set(
      output.dependencies.map((d) => `${key(d.sourceId)} ${key(d.targetId)} ${d.type} ${d.status}`),
    );
    const owned = expected[revision].dependencies
      .filter((d) => ownedByF04.has(d.type))
      .map((d) => `${d.source} ${d.target} ${d.type} ${d.status}`);

    expect(owned).toHaveLength(19);
    expect([...rows].sort()).toEqual([...owned, ...untilF11].sort());
    expect(output.unresolvedReferences).toEqual([]);
  });

  it('proves every link with the code that makes it', async () => {
    const { rows } = await resolved;

    expect(rows).toEqual(evidence(orderLine));
  });
});

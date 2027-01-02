import { describe, expect, it } from 'vitest';
import { analyzeImpact } from '../../src/index.ts';
import type { TestEntry } from '../helpers/git-repo.ts';
import { compareFiles, lines } from './helpers.ts';

// F11 T9: schemas, models and collections between two revisions. AC10 (collection), AC20 and AC28
// (schema, model). Worked out by hand from the spec.

const manifest = {
  'package.json': JSON.stringify({ dependencies: { mongodb: '6', mongoose: '8' } }),
};
const mongoose = `const mongoose = require('mongoose');\n`;

/** The changes as `modified a.js|model|Order: data-access`, and the limitations. */
async function compared(base: Record<string, TestEntry>, head: Record<string, TestEntry>) {
  const { changes } = await compareFiles({ ...manifest, ...base }, head);
  return {
    changed: changes.changedEntities.map((e) => {
      const kinds = [...e.detailKinds, ...(e.fallbackReason ? [`[${e.fallbackReason}]`] : [])];
      return `${e.changeKind} ${e.key.slice(e.key.indexOf('|') + 1)}: ${kinds.join(' ')}`.trim();
    }),
    limitations: changes.limitations.map((l) => `${l.code} ${l.path}: ${l.message}`),
  };
}

const fields = (...names: string[]) =>
  `new mongoose.Schema({ ${names.map((name) => `${name}: String`).join(', ')} })`;

describe('a changed schema or model (AC20)', { timeout: 60_000 }, () => {
  it.each<[string, (schema: string) => string, string]>([
    ['bound to a name', (schema) => `const orderSchema = ${schema};`, 'orderSchema'],
    ['assigned to module.exports', (schema) => `module.exports = ${schema};`, 'default'],
    [
      'inside the call of a bound model',
      (schema) => `const Order = mongoose.model('Order', ${schema});`,
      'Order.schema',
    ],
    [
      'inside the call of an exported model',
      (schema) => `module.exports = mongoose.model('Order', ${schema});`,
      'Order.schema',
    ],
  ])('is only the schema, for one %s', async (_, text, name) => {
    const write = (schema: string) => ({ 'm.js': `${mongoose}${text(schema)}\n` });

    expect(await compared(write(fields('a')), write(fields('a', 'b')))).toEqual({
      changed: [`modified m.js|schema|${name}: schema`],
      limitations: [],
    });
  });

  it.each([
    ['a schema with a name', `const orderSchema = ${fields('a')};\n`, 'orderSchema'],
    ['a schema in its call', '', fields('a')],
  ])('is only the model, for another registered name and %s', async (_, before, schema) => {
    const write = (name: string) => ({
      'm.js': `${mongoose}${before}const Order = mongoose.model('${name}', ${schema});\n`,
    });

    expect(await compared(write('Order'), write('Orders'))).toEqual({
      changed: ['modified m.js|model|Order: data-access'],
      limitations: [],
    });
  });
});

describe('a schema in a local const (AC31)', { timeout: 60_000 }, () => {
  const make = (schema: string, index: string, more = '') => ({
    'm.js': `${mongoose}function make() {
  const schema = ${schema};
  schema.index(${index});
  ${more}return mongoose.model('X', schema);
}
`,
  });
  const before = make(fields('a'), '{ a: 1 }');

  it.each([
    ['a field', fields('a', 'b')],
    ['an option', "new mongoose.Schema({ a: String }, { collection: 'x' })"],
  ])('is all that changes with %s', async (_, schema) => {
    expect(await compared(before, make(schema, '{ a: 1 }'))).toEqual({
      changed: ['modified m.js|schema|X.schema: schema'],
      limitations: [],
    });
  });

  it('is not changed by a later statement, which belongs to the function', async () => {
    expect(await compared(before, make(fields('a'), '{ a: -1 }'))).toEqual({
      changed: ['modified m.js|function|make: body'],
      limitations: [],
    });
  });

  it('affects what uses either of its two models', async () => {
    const second = "mongoose.model('Y', schema);\n  ";
    const use = (name: string) =>
      `${mongoose}exports.go = () => mongoose.model('${name}').find();\n`;
    const comparison = await compareFiles(
      { ...manifest, ...make(fields('a'), '{}', second), 'x.js': use('X'), 'y.js': use('Y') },
      make(fields('a', 'b'), '{}', second),
    );
    const { impacts } = analyzeImpact(comparison);

    expect(comparison.changes.changedEntities.map(({ key }) => key)).toEqual([
      '.|m.js|schema|Y.schema',
    ]);
    const inHead = impacts.filter(({ revision }) => revision === 'head');
    expect(
      inHead.map((i) => `${i.entityId.slice(i.entityId.indexOf('|') + 1)} ${i.distance}`).sort(),
    ).toEqual(['m.js|model|X 1', 'm.js|model|Y 1', 'x.js|function|go 2', 'y.js|function|go 2']);
  });
});

describe('a model file that is renamed from .js to .ts (AC28)', { timeout: 60_000 }, () => {
  const text = (...names: string[]) =>
    lines(
      `const mongoose = require('mongoose');`,
      `const orderSchema = ${fields(...names)};`,
      `const Order = mongoose.model('Order', orderSchema);`,
      `const User = mongoose.models.User || mongoose.model('User', ${fields('x')});`,
      `exports.Role = mongoose.model('Role', ${fields('y')});`,
      'module.exports.Order = Order;',
      'module.exports.User = User;',
    );

  it('reports no schema or model', async () => {
    expect(
      await compared(
        { 'm.js': text('a', 'b', 'c') },
        { 'm.js': null, 'm.ts': text('a', 'b', 'c') },
      ),
    ).toEqual({ changed: ['modified m.ts|file|m.ts: renamed'], limitations: [] });
  });

  it('reports the one schema that is edited too', async () => {
    expect(
      await compared(
        { 'm.js': text('a', 'b', 'c') },
        { 'm.js': null, 'm.ts': text('a', 'b', 'd') },
      ),
    ).toEqual({
      changed: ['modified m.ts|file|m.ts: renamed', 'modified m.ts|schema|orderSchema: schema'],
      limitations: [],
    });
  });
});

/** Longer than the 1 MiB that is read. */
const padding = `// ${'x'.repeat(1_048_576)}\n`;
const one = lines('function one() {', '  return 1;', '}');
const go = lines('function go(db) {', `  return db.collection('orders').find();`, '}');
const brokenGo = lines('function go(db) {', `  return db.collection('orders'.find(;`, '}');
const limitation = (path: string, cause: string, oneSided: number) =>
  `CHANGE_NOT_FULLY_ANALYZED ${path}: ${cause} Entities found on one side only: ${oneSided}. ` +
  'Added or deleted entities and changed exports may be missing, and the complexity total is ' +
  'incomplete.';
const brokenIn = (side: string) => `In ${side}, the file has a syntax error.`;

describe('a collection (AC10)', { timeout: 60_000 }, () => {
  it('is added and deleted with its only use, in files that are read', async () => {
    const other = go.replace('orders', 'users');

    expect(await compared({ 'u.js': go }, { 'u.js': other })).toEqual({
      changed: [
        'deleted .|collection|orders:',
        'added .|collection|users:',
        'modified u.js|function|go: body',
      ],
      limitations: [],
    });
  });

  it('is no change while another use of it is left', async () => {
    expect(await compared({ 'u.js': go, 'v.js': go }, { 'v.js': null })).toEqual({
      changed: ['deleted v.js|file|v.js:', 'deleted v.js|function|go:'],
      limitations: [],
    });
  });

  // The function that holds the error is missing on one side too, so two entities are.
  it.each([
    ['deleted', 'head', go, brokenGo],
    ['added', 'base', brokenGo, go],
  ])('is not %s when its only use is beside a syntax error in %s', async (_, side, base, head) => {
    expect(await compared({ 'u.js': one + base }, { 'u.js': one + head })).toEqual({
      changed: ['modified u.js|file|u.js: [syntax-error]'],
      limitations: [limitation('u.js', brokenIn(side), 2)],
    });
  });

  it('is not deleted when its only use is in a file that is too large in head', async () => {
    // The file, its function and the collection are missing in head.
    expect(await compared({ 'u.js': go }, { 'u.js': padding + go })).toEqual({
      changed: ['modified u.js|file|u.js: [not-analyzed]'],
      limitations: [limitation('u.js', 'In head, the file was skipped (oversized).', 3)],
    });
  });

  it('is not deleted when the file is renamed and broken', async () => {
    const rest = lines(...Array.from({ length: 30 }, (_, i) => `const value${i} = ${i};`));
    const { changed, limitations } = await compared(
      { 'u.js': rest + go },
      { 'u.js': null, 'w.js': rest + brokenGo },
    );

    expect(changed).toEqual(['modified w.js|file|w.js: renamed [syntax-error]']);
    expect(limitations).toEqual([limitation('w.js', brokenIn('head'), 2)]);
  });

  it('is not deleted when one of its two files was not read', async () => {
    expect(
      await compared({ 'u.js': one + go, 'v.js': go }, { 'u.js': one + brokenGo, 'v.js': null }),
    ).toEqual({
      changed: [
        'modified u.js|file|u.js: [syntax-error]',
        'deleted v.js|file|v.js:',
        'deleted v.js|function|go:',
      ],
      limitations: [limitation('u.js', brokenIn('head'), 2)],
    });
  });

  it('is deleted when another file was not read', async () => {
    const broken = lines('function one() {', '  return 1 + ;', '}');

    expect(
      await compared({ 'u.js': one + go, 'v.js': one }, { 'u.js': one, 'v.js': broken }),
    ).toEqual({
      changed: [
        'deleted .|collection|orders:',
        'deleted u.js|function|go:',
        'modified v.js|file|v.js: [syntax-error]',
      ],
      limitations: [limitation('v.js', brokenIn('head'), 1)],
    });
  });

  const make = (file: string) =>
    `const { orders } = require('${file}');\nfunction go() { return orders.find(); }\n`;
  const named = `const { NAME } = require('./mid');
function go(db) { return db.collection(NAME).find(); }
`;

  // Each file that breaks holds no use itself. Only its own entity and the collection are at stake.
  it.each<[string, Record<string, string>, string, string]>([
    [
      'holds its name',
      { 'mid.js': "exports.NAME = 'orders';\n", 'u.js': named },
      'mid.js',
      "exports.NAME = 'orders' + ;\n",
    ],
    [
      'only passes its name on',
      {
        'n.js': "exports.NAME = 'orders';\n",
        'mid.js': "exports.NAME = require('./n').NAME;\n",
        'u.js': named,
      },
      'mid.js',
      "exports.NAME = require('./n' + ).NAME;\n",
    ],
    [
      'only passes the collection on',
      {
        'c.js': "exports.orders = globalThis.db.collection('orders');\n",
        'mid.js': "exports.orders = require('./c').orders;\n",
        'u.js': make('./mid'),
      },
      'mid.js',
      "exports.orders = require('./c' + ).orders;\n",
    ],
    [
      'passes it on to an object that is filled later',
      {
        'c.js': "exports.orders = globalThis.db.collection('orders');\n",
        'mid.js': "exports.orders = require('./c').orders;\n",
        'all.js': "const all = {};\nall.orders = require('./mid').orders;\nmodule.exports = all;\n",
        'u.js': "const all = require('./all');\nfunction go() { return all.orders.find(); }\n",
      },
      'mid.js',
      "exports.orders = require('./c' + ).orders;\n",
    ],
    [
      'makes its database',
      {
        'mid.js': `const { MongoClient } = require('mongodb');
exports.db = new MongoClient('').db();
`,
        'u.js': "const { db } = require('./mid');\nexports.orders = db.collection('orders');\n",
      },
      'mid.js',
      "const { MongoClient } = require('mongodb');\nexports.db = [new MongoClient('').db();\n",
    ],
  ])('is not deleted when a file that %s was not read', async (_, base, path, broken) => {
    expect(await compared(base, { [path]: broken })).toEqual({
      changed: [`modified ${path}|file|${path}: [syntax-error]`],
      limitations: [limitation(path, brokenIn('head'), 1)],
    });
  });

  it('is not added when the file that holds its name was not read in base', async () => {
    const name = "exports.NAME = 'orders';\n";

    expect(
      await compared({ 'mid.js': name.replace(';', ' + ;'), 'u.js': named }, { 'mid.js': name }),
    ).toEqual({
      changed: ['modified mid.js|file|mid.js: [syntax-error]'],
      limitations: [limitation('mid.js', brokenIn('base'), 1)],
    });
  });

  it('is deleted when its user imports a broken file that it did not come through', async () => {
    const user = (body: string) =>
      `const { one } = require('./h');\nfunction go(db) { return ${body}; }\n`;

    expect(
      await compared(
        { 'h.js': 'exports.one = 1;\n', 'u.js': user("db.collection('orders').find(one)") },
        { 'h.js': 'exports.one = 1 + ;\n', 'u.js': user('one') },
      ),
    ).toEqual({
      changed: [
        'deleted .|collection|orders:',
        'modified h.js|file|h.js: [syntax-error]',
        'modified u.js|function|go: body',
      ],
      limitations: [limitation('h.js', brokenIn('head'), 0)],
    });
  });

  it('is not deleted without a word when the file that was not read is unchanged', async () => {
    const broken = lines('const broken = 1 + ;') + go;
    const { changed, limitations } = await compared(
      { 'u.js': broken },
      { 'package.json': JSON.stringify({ dependencies: { express: '5' } }) },
    );

    expect(changed.filter((each) => each.includes('collection'))).toEqual([]);
    expect(limitations).toEqual([limitation('u.js', `${brokenIn('base')} ${brokenIn('head')}`, 1)]);
  });
});

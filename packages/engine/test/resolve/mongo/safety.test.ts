import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RepositoryIndexSchema } from '@cs/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lines } from '../../change/helpers.ts';
import { file } from '../helpers.ts';
import { indexed } from '../linked.ts';

// F11 T10: what holds for every link of MongoDB (AC27), and a file that is nested too deeply
// (choice 4 of the plan). AC27's pattern in a route path comes with Express (T18).

const orderModel = lines(
  "const mongoose = require('mongoose');",
  'const OrderSchema = new mongoose.Schema({ total: Number });',
  "module.exports = mongoose.model('Order', OrderSchema);",
);

describe('nothing of the repository is run or read from disk (AC27)', () => {
  const start = process.cwd();
  let folder = '';
  let marker = '';
  const inFolder = (name: string) => join(folder, name);
  const writesMarker = () =>
    `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'run');\n`;

  beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), 'cs-f11-'));
    marker = inFolder('marker');
    mkdirSync(inFolder('empty'));
    for (const name of ['mongoose', 'mongodb']) {
      const installed = join(inFolder('filled'), 'node_modules', name);
      mkdirSync(installed, { recursive: true });
      writeFileSync(join(installed, 'package.json'), `{"name":"${name}","types":"index.d.ts"}`);
      writeFileSync(join(installed, 'index.js'), writesMarker());
      writeFileSync(join(installed, 'index.d.ts'), 'export declare function model(): string;\n');
    }
  });
  afterAll(() => {
    process.chdir(start);
    rmSync(folder, { recursive: true, force: true });
  });

  it('gives the same index where the packages are installed, and runs nothing', async () => {
    const files = [
      file('order.js', writesMarker() + orderModel),
      file(
        'go.js',
        lines(
          "const { MongoClient } = require('mongodb');",
          "const Order = require('./order');",
          "const db = new MongoClient('mongodb://127.0.0.1:1').db();",
          `function go() { ${writesMarker().trim()} return [Order.find(), db.collection('logs').insertOne({})]; }`,
        ),
      ),
    ];
    const script = `node -e "require('fs').writeFileSync(${JSON.stringify(marker)}, 'run')"`;
    const configs = {
      'package.json': JSON.stringify({
        scripts: { prepare: script, postinstall: script },
        dependencies: { mongodb: '6', mongoose: '8' },
      }),
    };

    process.chdir(inFolder('empty'));
    const first = await indexed(files, { configs });
    process.chdir(inFolder('filled'));
    const second = await indexed(files, { configs });

    expect(JSON.stringify(second.index)).toBe(JSON.stringify(first.index));
    expect(first.links.map((link) => link.split(' @ ')[0])).toEqual(
      expect.arrayContaining([
        'go.js|function|go READS order.js|model|Order model-operation resolved',
        'go.js|function|go WRITES .|collection|logs driver-operation resolved',
      ]),
    );
    expect(existsSync(marker)).toBe(false);
  });
});

describe('the index (AC27)', () => {
  const secret = 'do-not-copy-this';
  const long = 'x'.repeat(300);
  const both = JSON.stringify({ dependencies: { mongodb: '6', mongoose: '8' } });
  const configs = { 'a/package.json': both, 'b/package.json': both };
  const inPackage = (path: string, text: string) => ({
    ...file(path, text),
    package: path.split('/')[0] ?? '.',
  });
  const model = (name: string) =>
    lines(
      "const { model, Schema } = require('mongoose');",
      `const schema = new Schema({ note: { type: String, default: '${secret}', match: /${secret}/ } });`,
      `schema.index({ note: 1 }, { name: '${secret}' });`,
      `module.exports = model('${name}', schema);`,
    );
  const files = [
    // Two models with one name, so a lookup by it is ambiguous in the package.
    inPackage('a/one.js', model('Twice')),
    inPackage('a/two.js', model('Twice')),
    inPackage('a/once.js', model('Once')),
    // One collection that several files use, with its name in another file, in each package.
    inPackage('a/names.js', "exports.LOGS = 'logs';\n"),
    inPackage(
      'a/z.js',
      lines(
        "const { LOGS } = require('./names');",
        "const { MongoClient } = require('mongodb');",
        `const db = new MongoClient('mongodb://user:${secret}@host').db('${secret}');`,
        `exports.z = () => db.collection(LOGS).find({ note: '${secret}' });`,
      ),
    ),
    inPackage('a/y.js', "exports.y = (db) => db.collection('logs').insertOne({});\n"),
    inPackage('b/x.js', "exports.x = (db) => db.collection('logs').deleteOne({});\n"),
    // Two ways to one model, and a document.
    inPackage(
      'a/use.js',
      lines(
        "const mongoose = require('mongoose');",
        "const Once = require('./once');",
        'async function use(id) {',
        `  await Once.updateOne({ note: '${secret}' }, {});`,
        `  await mongoose.model('Once').updateOne({ id }, { note: '${long}' });`,
        '  const one = await Once.findById(id);',
        '  await one.save();',
        `  return mongoose.model('Twice').find({ note: '${long}' });`,
        '}',
      ),
    ),
  ];
  const options = { configs, folders: ['a', 'b'] };

  it('is byte-identical for the same input in any order', async () => {
    const json = async (given: typeof files, held = configs) =>
      JSON.stringify((await indexed(given, { ...options, configs: held })).index);
    const first = await json(files);
    const turned = { 'b/package.json': both, 'a/package.json': both };

    expect(await json(files)).toBe(first);
    expect(await json([...files].reverse(), turned)).toBe(first);
    for (const by of [2, 5]) {
      expect(await json([...files.slice(by), ...files.slice(0, by)])).toBe(first);
    }
  });

  it('passes the contract and holds no source text beyond the cut expressions', async () => {
    const { index, ofKind, unresolved } = await indexed(files, options);
    const json = JSON.stringify(index);

    RepositoryIndexSchema.parse(index);
    // The sample does what it is for: all four kinds of place that could copy text are reached.
    expect(
      ofKind('model', 'collection')
        .map((e) => e.key)
        .sort(),
    ).toEqual([
      'a|a/once.js|model|Once',
      'a|a/one.js|model|Twice',
      'a|a/two.js|model|Twice',
      'a|a|collection|logs',
      'b|b|collection|logs',
    ]);
    expect(unresolved.some((each) => each.startsWith('ambiguous'))).toBe(true);
    expect(json).not.toContain(secret);
    expect(json).not.toContain(long);
    for (const { expression } of index.unresolvedReferences) {
      expect(expression.text.length).toBeLessThanOrEqual(200);
    }
  });
});

describe('a file that is nested too deeply (choice 4)', () => {
  const nested = (depth: number) => `${'['.repeat(depth)}${']'.repeat(depth)}`;

  it.each([
    ['in a schema', `const S = new Schema({ a: ${nested(20_000)} });`],
    ['in a query', `function f() { return Order.find({ a: ${nested(20_000)} }); }`],
    ['in a chain of calls', `function f() { return Order.find()${'.sort()'.repeat(5_000)}; }`],
  ])('is left out %s and reported once, and the others keep their links', async (_, body) => {
    const { index, links, keys } = await indexed([
      file('order.js', orderModel),
      file('go.js', "const Order = require('./order');\nfunction go() { return Order.find(); }\n"),
      file(
        'deep.js',
        lines(
          "const { model, Schema } = require('mongoose');",
          "const Order = require('./order');",
          "const Deep = model('Deep', new Schema({}));",
          'function early() { return Order.find(); }',
          body,
        ),
      ),
    ]);

    expect(index.diagnostics).toEqual([
      {
        code: 'PARSE_ERROR',
        message: 'The file is nested too deeply to be analyzed.',
        path: 'deep.js',
      },
    ]);
    // No half of its links stays, and no model or schema: it keeps what F03 gave.
    expect(keys('model', 'schema').sort()).toEqual([
      'order.js|model|Order',
      'order.js|schema|OrderSchema',
    ]);
    expect(keys('variable')).toContain('deep.js|variable|Deep');
    expect(links.sort()).toEqual([
      'go.js|function|go READS order.js|model|Order model-operation resolved @ 2:Order.find()',
      'order.js|model|Order USES_SCHEMA order.js|schema|OrderSchema model-schema resolved @ 3:OrderSchema',
    ]);
  });
});

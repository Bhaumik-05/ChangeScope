import { describe, expect, it } from 'vitest';
import { file } from '../helpers.ts';
import { indexed } from '../linked.ts';

// F11 T6: a model that is looked up by its registered name. AC22.

const mongoose = `const mongoose = require('mongoose');\n`;
/** A file that registers a model; its binding has another name, which is never looked up. */
const defines = (path: string, name = 'Order', folder = '.') => ({
  ...file(path, `${mongoose}const Model1 = mongoose.model('${name}', new mongoose.Schema({}));`),
  package: folder,
});
const u = (body: string, path = 'u.js', folder = '.') => ({
  ...file(path, `${mongoose}${body}`),
  package: folder,
});
const go = `function go() { return mongoose.model('Order').find(); }`;
/** What is found in `u.js`. */
const ofUser = <T extends { links: string[] }>(found: T) => ({
  ...found,
  links: found.links.filter((l) => l.startsWith('u.js')),
});

describe('a lookup by name (AC22)', () => {
  it.each([
    ['model()', "mongoose.model('Order')"],
    ['model() with no schema', "mongoose.model('Order', undefined)"],
    ['models', 'mongoose.models.Order'],
    ['models with a key', "mongoose.models['Order']"],
    ['a connection', "mongoose.createConnection('').model('Order')"],
    ['a static name', "mongoose.model('Or' + 'der')"],
  ])('is an inferred link to the only definition, through %s', async (_, lookup) => {
    const { links, unresolved } = ofUser(
      await indexed([defines('order.js'), u(`function go() { return ${lookup}.create({}); }`)]),
    );

    expect(links).toEqual([
      `u.js|function|go WRITES order.js|model|Model1 model-name inferred @ 2:${lookup}.create({})`,
    ]);
    expect(unresolved).toEqual([]);
  });

  it('is followed through a variable, which references the model when it has an entity', async () => {
    const { links } = ofUser(
      await indexed([
        defines('order.js'),
        u(`const Order = mongoose.model('Order');
function go() { return Order.find(); }
function local() { const M = mongoose.models.Order; return M.deleteOne({}); }`),
      ]),
    );

    expect(links).toEqual([
      'u.js|function|go READS order.js|model|Model1 model-name inferred @ 3:Order.find()',
      'u.js|function|go REFERENCES u.js|variable|Order reference resolved @ 3:Order',
      'u.js|function|local WRITES order.js|model|Model1 model-name inferred @ 4:M.deleteOne({})',
      "u.js|variable|Order REFERENCES order.js|model|Model1 model-name inferred @ 2:mongoose.model('Order')",
    ]);
  });

  it('is followed from a file that exports it', async () => {
    const { links, unresolved } = ofUser(
      await indexed([
        defines('order.js'),
        file('found.js', `${mongoose}module.exports = mongoose.model('Order');`),
        file('u.js', `const Order = require('./found');\nfunction go() { return Order.find(); }`),
      ]),
    );

    expect(links).toEqual([
      'u.js|function|go READS order.js|model|Model1 model-name inferred @ 2:Order.find()',
    ]);
    expect(unresolved).toEqual([]);
  });

  it('prefers the definition of its own package, then the only one elsewhere', async () => {
    const manifest = JSON.stringify({ dependencies: { mongoose: '8' } });
    const configs = { 'a/package.json': manifest, 'b/package.json': manifest };
    const read = async (...files: ReturnType<typeof u>[]) => {
      const { links, unresolved } = await indexed(files, { folders: ['a', 'b', 'c'], configs });
      return [...links.filter((l) => l.includes(' READS ')), ...unresolved];
    };
    const at = "2:mongoose.model('Order')";
    const [a, b] = [defines('a/order.js', 'Order', 'a'), defines('b/order.js', 'Order', 'b')];
    const inB = u(go, 'b/u.js', 'b');

    expect(await read(a, b, inB)).toEqual([
      `b|b/u.js|function|go READS b|b/order.js|model|Model1 model-name inferred @ ${at}.find()`,
    ]);
    expect(await read(a, inB)).toEqual([
      `b|b/u.js|function|go READS a|a/order.js|model|Model1 model-name inferred @ ${at}.find()`,
    ]);
    // Two elsewhere, and none in its own package.
    expect(await read(a, defines('a/again.js', 'Order', 'a'), inB)).toEqual([
      `ambiguous b|b/u.js|function|go @ ${at} | a|a/again.js|model|Model1 | a|a/order.js|model|Model1`,
    ]);
  });

  it.each([
    ['there is none', [], 'unknown-model', "mongoose.model('Order')"],
    [
      'only the binding has the name',
      [defines('m.js', 'Other')],
      'unknown-model',
      "mongoose.model('Model1')",
    ],
    ['the name is in a variable', [defines('order.js')], 'computed-model', 'mongoose.model(name)'],
    ['the key is computed', [defines('order.js')], 'computed-model', 'mongoose.models[name]'],
  ])('is reported once, at the lookup, when %s', async (_, files, reason, lookup) => {
    const { links, unresolved } = ofUser(
      await indexed([
        ...files,
        u(`class Own { find() {} }
function go(name) { const M = ${lookup}; return [M.find(), M.find()]; }`),
      ]),
    );

    expect(links).toEqual([]);
    expect(unresolved).toEqual([`${reason} u.js|function|go @ 3:${lookup}`]);
  });

  it('does not see a model whose registered name cannot be read', async () => {
    const { unresolved } = await indexed([
      file(
        'm.js',
        `${mongoose}const Order = mongoose.model(process.env.NAME, new mongoose.Schema({}));`,
      ),
      u(go),
    ]);

    expect(unresolved).toEqual(["unknown-model u.js|function|go @ 2:mongoose.model('Order')"]);
  });

  it('sees the models of test files only from a test file', async () => {
    const files = [defines('a.test.js'), u(go), u(go, 'b.test.js')];
    const { links, unresolved } = await indexed(files, { tests: ['a.test.js', 'b.test.js'] });

    expect(links.filter((l) => l.includes(' READS '))).toEqual([
      "b.test.js|function|go READS a.test.js|model|Model1 model-name inferred @ 2:mongoose.model('Order').find()",
    ]);
    expect(unresolved).toEqual(["unknown-model u.js|function|go @ 2:mongoose.model('Order')"]);
  });

  it.each([
    [
      'the check before a definition',
      `const M = mongoose.models.X || mongoose.model('X', new mongoose.Schema({}));`,
    ],
    ['deleting it', 'delete mongoose.models.X;'],
    ['setting it', 'mongoose.models.X = 1;'],
    ['what every object has', "mongoose.models.hasOwnProperty('X');"],
    ['all models', 'Object.keys(mongoose.models);'],
    ['a function of the project', "function model(name) {}\nmodel('X');"],
    ['a member of something else', "function f(db) { return [db.model('X'), db.models.X]; }"],
  ])('is not %s', async (_, body) => {
    expect((await indexed([u(body)])).unresolved).toEqual([]);
  });

  it('makes the one link of a function inferred, when another way is resolved', async () => {
    const { links } = ofUser(
      await indexed([
        file(
          'order.js',
          `${mongoose}exports.Order = mongoose.model('Order', new mongoose.Schema({}));`,
        ),
        u(`const { Order } = require('./order');
function go() { return [Order.find(), mongoose.model('Order').find()]; }`),
      ]),
    );

    expect(links).toHaveLength(1);
    expect(links[0]).toContain('u.js|function|go READS order.js|model|Order ');
    expect(links[0]).toContain(' inferred @ ');
  });
});

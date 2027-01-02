import { describe, expect, it } from 'vitest';
import { file } from '../helpers.ts';
import { indexed } from '../linked.ts';

// F11 T5: reads and writes of a model. AC21 and, for models, AC26.

const order = file(
  'order.js',
  `const mongoose = require('mongoose');
const S = new mongoose.Schema({});
const Order = mongoose.model('Order', S);
module.exports = { Order };`,
);
/** The links of `u.js`, whose first line imports `Order`. */
async function usesOf(body: string, ...others: ReturnType<typeof file>[]) {
  const { links, unresolved, index } = await indexed([
    order,
    file('u.js', `const { Order } = require('./order');\n${body}`),
    ...others,
  ]);
  return {
    links: links.filter((l) => l.startsWith('u.js')),
    unresolved,
    external: index.externalCallCount,
  };
}
const go = 'u.js|function|go';
const target = 'order.js|model|Order';

const reads =
  'find findOne findById count countDocuments estimatedDocumentCount distinct exists aggregate where watch';
const writes =
  'create insertOne insertMany insert save bulkSave bulkWrite update updateOne updateMany replaceOne deleteOne deleteMany remove findOneAndUpdate findOneAndReplace findOneAndDelete findOneAndRemove findByIdAndUpdate findByIdAndDelete findByIdAndRemove';

describe('an operation on a model (AC21)', () => {
  it.each([
    ...reads.split(' ').map((name) => ['READS', name]),
    ...writes.split(' ').map((name) => ['WRITES', name]),
  ])('gives %s for %s', async (type, name) => {
    // A method of the project with the same name would make F04 report the call.
    const { links, unresolved, external } = await usesOf(
      `class Own { ${name}() {} }\nfunction go() { return Order.${name}({}); }`,
    );

    expect(links).toEqual([
      `${go} ${type} ${target} model-operation resolved @ 3:Order.${name}({})`,
    ]);
    expect(unresolved).toEqual([]);
    // With `new mongoose.Schema` and `mongoose.model` of the other file.
    expect(external).toBe(3);
  });

  it.each([
    ['its collection', 'Order.collection.find({})', 'READS', 'Order.collection.find({})'],
    ['a query that goes on', 'Order.find({}).sort(1).lean()', 'READS', 'Order.find({})'],
    ['an assertion', '(Order).find({})', 'READS', '(Order).find({})'],
    [
      'an aggregation',
      'Order.aggregate([{ $match: {} }])',
      'READS',
      'Order.aggregate([{ $match: {} }])',
    ],
    [
      'one with $out',
      "Order.aggregate([{ $out: 'x' }])",
      'WRITES',
      "Order.aggregate([{ $out: 'x' }])",
    ],
    [
      'one with $merge',
      "Order.aggregate([{ $match: {} }, { $merge: { into: 'x' } }])",
      'WRITES',
      "Order.aggregate([{ $match: {} }, { $merge: { into: 'x' } }])",
    ],
  ])('is found on %s', async (_, code, type, at) => {
    const { links } = await usesOf(`function go() { return ${code}; }`);

    expect(links).toEqual([`${go} ${type} ${target} model-operation resolved @ 2:${at}`]);
  });

  it('gives a function that reads and writes both, and keeps its other uses', async () => {
    const { links } = await usesOf(
      'async function go() { await Order.find(); await Order.find(); await Order.create({}); return [Order, new Order()]; }',
    );

    expect(links).toEqual([
      `${go} CALLS ${target} new resolved @ 2:new Order()`,
      `${go} READS ${target} model-operation resolved @ 2:Order.find(), 2:Order.find()`,
      `${go} REFERENCES ${target} reference resolved @ 2:Order`,
      `${go} WRITES ${target} model-operation resolved @ 2:Order.create({})`,
    ]);
  });

  it('belongs to the file outside a function, and to the method around it', async () => {
    const { links } = await usesOf(
      'const all = Order.find();\nclass Repo { list() { return [1].map(() => Order.count()); } }',
    );

    expect(links).toEqual([
      `u.js|file|u.js READS ${target} model-operation resolved @ 2:Order.find()`,
      `u.js|method|Repo.list READS ${target} model-operation resolved @ 3:Order.count()`,
    ]);
  });

  it.each([
    ['a constant', 'function go() { const M = Order; return M.find(); }', 'M.find()'],
    [
      'a member of an object',
      'const db = { Order };\nfunction go() { return db.Order.find(); }',
      'db.Order.find()',
    ],
    [
      'a name taken from an object',
      'const db = { all: { Order } };\nfunction go() { const { Order: M } = db.all; return M.find(); }',
      'M.find()',
    ],
  ])('follows %s', async (_, body, at) => {
    const { links } = await usesOf(body);

    expect(links.filter((l) => l.includes(' READS '))).toEqual([
      `${go} READS ${target} model-operation resolved @ ${body.split('\n').length + 1}:${at}`,
    ]);
  });

  it.each([
    ['a list', 'function go(list) { return list.find((x) => x); }'],
    ['another value', 'const list = [Order];\nfunction go() { return list.find(Boolean); }'],
    ['an unknown member', 'function go() { return Order.schema.find, Order.matchAll(); }'],
    ['a member of the schema', 'function go() { return Order.schema.remove("a"); }'],
    ['a model that is set again', 'function go(x) { let M = Order; M = x; return M.find(); }'],
    ['a parameter', 'function go(Order) { return Order.find(); }'],
    ['a query', 'function go() { return Order.populate().find(); }'],
    ['a choice', 'function go(a) { return (a ? Order : a).find(); }'],
  ])('is none on %s (must not)', async (_, body) => {
    const { links } = await usesOf(body);

    expect(links.filter((l) => / (READS|WRITES) /.test(l))).toEqual([]);
  });
});

describe('an operation on a model without a binding', () => {
  const role = file(
    'role.js',
    `const mongoose = require('mongoose');
module.exports = mongoose.model('Role', new mongoose.Schema({}));`,
  );

  it('is linked, and the call counts as external (AC26)', async () => {
    const { links, unresolved, index } = await indexed([
      role,
      file(
        'u.js',
        `const Role = require('./role');
class Own { create() {} }
function go() { return [Role.find(), Role.create({}), Role.other()]; }`,
      ),
    ]);

    expect(links.filter((l) => l.startsWith('u.js'))).toEqual([
      'u.js|function|go READS role.js|model|Role model-operation resolved @ 3:Role.find()',
      'u.js|function|go REFERENCES role.js|model|Role reference resolved @ 3:Role',
      'u.js|function|go WRITES role.js|model|Role model-operation resolved @ 3:Role.create({})',
    ]);
    expect(unresolved).toEqual([]);
    // Two in role.js, and the three calls of `go`.
    expect(index.externalCallCount).toBe(5);
  });

  it('is found in the function that makes the model', async () => {
    const { links } = await indexed([
      file(
        'm.js',
        `const mongoose = require('mongoose');
function go(S) { const M = mongoose.model('M', S); return M.deleteMany(); }`,
      ),
    ]);

    expect(links).toEqual([
      'm.js|function|go WRITES m.js|model|M model-operation resolved @ 2:M.deleteMany()',
    ]);
  });
});

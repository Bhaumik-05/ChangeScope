import { describe, expect, it } from 'vitest';
import { file } from '../helpers.ts';
import { indexed } from '../linked.ts';

// F11 T7: what is done to a document of a model. AC23.

const order = file(
  'order.js',
  `const mongoose = require('mongoose');
exports.Order = mongoose.model('Order', new mongoose.Schema({}));
const shape = new mongoose.Schema({});
exports.shape = shape;`,
);
/** The links and unresolved references of `u.js`, whose function `go` has this body. */
async function inGo(body: string, parameters = 'x') {
  const { links, unresolved } = await indexed([
    order,
    file(
      'u.js',
      `const { Order, shape } = require('./order');\nasync function go(${parameters}) {\n${body}\n}`,
    ),
  ]);
  return {
    writes: links.filter((l) => l.startsWith('u.js') && l.includes(' WRITES ')),
    unresolved,
  };
}
const write = (line: number, call: string, rule = 'document-operation resolved') =>
  `u.js|function|go WRITES order.js|model|Order ${rule} @ ${line}:${call}`;

describe('a document of a model (AC23)', () => {
  it.each([
    ['new', 'new Order(x)'],
    ['create', 'await Order.create({ x })', 'Order.create({ x })'],
    ['findOne', 'await Order.findOne({ x })'],
    ['findById', 'await Order.findById(x)'],
    ['a query without await', 'Order.findById(x)'],
    ['findOneAndUpdate', 'await Order.findOneAndUpdate({}, x)', 'Order.findOneAndUpdate({}, x)'],
    ['findByIdAndUpdate', 'await Order.findByIdAndUpdate(x)', 'Order.findByIdAndUpdate(x)'],
    [
      'a chain',
      "await Order.findOne().populate('a').select('b').sort('c').session(x).orFail().setOptions({}).exec()",
    ],
  ])('is written by save(), when it comes from %s', async (_, value, own?: string) => {
    const { writes, unresolved } = await inGo(`const doc = ${value};\nawait doc.save();`);

    // One link, with each place as its evidence.
    const places = [...(own ? [`3:${own}`] : []), '4:doc.save()'];
    expect(writes).toHaveLength(1);
    expect(writes[0]).toContain(
      'u.js|function|go WRITES order.js|model|Order document-operation resolved @ ',
    );
    for (const place of places) expect(writes[0]).toContain(place);
    expect(unresolved).toEqual([]);
  });

  it.each(['save', 'deleteOne', 'remove', 'updateOne', 'replaceOne'])(
    'is written by %s()',
    async (name) => {
      const { writes } = await inGo(`const doc = await Order.findOne();\ndoc.${name}();`);

      expect(writes).toEqual([write(4, `doc.${name}()`)]);
    },
  );

  it.each([
    ['let', 'let doc = new Order(x);\ndoc.save();', 4, 'doc.save()'],
    ['var', 'var doc = new Order(x);\ndoc.save();', 4, 'doc.save()'],
    ['new without a variable', 'await new Order(x).save();', 3, 'new Order(x).save()'],
    [
      'a query without a variable',
      '(await Order.findById(x)).save();',
      3,
      '(await Order.findById(x)).save()',
    ],
    ['a block', 'if (x) { const doc = new Order(x); doc.save(); }', 3, 'doc.save()'],
    [
      'a callback that uses the variable',
      'const doc = new Order(x);\nx.run(() => doc.save());',
      4,
      'doc.save()',
    ],
  ])('is found in %s', async (_, body, line, call) => {
    expect((await inGo(body)).writes).toEqual([write(line, call)]);
  });

  it.each([
    ['lean', 'const doc = await Order.findOne().lean();\ndoc.save();'],
    ['lean in the chain', "const doc = await Order.findOne().lean().populate('a');\ndoc.save();"],
    ['then', 'const doc = await Order.findOne().then((d) => d.other);\ndoc.save();'],
    ['a variable set again', 'let doc = new Order(x);\ndoc = x;\ndoc.save();'],
    ['a variable set later', 'let doc;\ndoc = new Order(x);\ndoc.save();'],
    ['a parameter', 'x.save();'],
    ['the parameter of a callback', 'Order.findOne().then((doc) => doc.save());'],
    ['a list', 'const doc = await Order.find();\ndoc.save();'],
    ['one of a list', 'for (const doc of await Order.find()) doc.save();'],
    ['a count', 'const doc = await Order.countDocuments();\ndoc.save();'],
    ['a member of a document', 'const doc = new Order(x);\ndoc.items.remove(x);'],
    ['what a document gives', 'const doc = new Order(x);\ndoc.toObject().save();'],
    ['a part of a document', 'const { doc } = await Order.findOne();\ndoc.save();'],
    ['another operation', 'const doc = new Order(x);\ndoc.insertMany();\ndoc.validate();'],
    ['made from a schema', 'const doc = new shape(x);\ndoc.save();'],
    ['a class of the project', 'class Own { save() {} }\nconst doc = new Own();\ndoc.save();'],
  ])('is not %s', async (_, body) => {
    expect((await inGo(body)).writes).toEqual([]);
  });

  it('is not a list that create gives', async () => {
    const { writes } = await inGo('const doc = await Order.create([x]);\ndoc.save();');

    expect(writes).toEqual([write(3, 'Order.create([x])', 'model-operation resolved')]);
  });

  it('is not an inner variable of the same name, nor a module-level one', async () => {
    const { links } = await indexed([
      order,
      file(
        'u.js',
        `const { Order } = require('./order');
const top = new Order({});
function go() { const doc = new Order({}); return (doc) => doc.save(); }
function other() { top.save(); }`,
      ),
    ]);

    expect(links.filter((l) => l.includes(' WRITES '))).toEqual([]);
  });

  it('is inferred when the model is looked up by its name', async () => {
    const { links, unresolved } = await indexed([
      order,
      file(
        'u.js',
        `const mongoose = require('mongoose');
const Model = mongoose.model('Order');
function go(x) { return new Model(x).save(); }
function none(x) { const doc = new (mongoose.model('None'))(x); doc.save(); }`,
      ),
    ]);

    expect(links.filter((l) => l.includes(' WRITES '))).toEqual([
      write(3, 'new Model(x).save()', 'document-operation inferred'),
    ]);
    expect(unresolved).toEqual(["unknown-model u.js|function|none @ 4:mongoose.model('None')"]);
  });

  it('keeps the call that makes the document, for a model without a binding', async () => {
    const { links, unresolved } = await indexed([
      file(
        'm.js',
        `const mongoose = require('mongoose');
module.exports = mongoose.model('M', new mongoose.Schema({}));`,
      ),
      file('u.js', `const M = require('./m');\nfunction go(x) { return new M(x).save(); }`),
    ]);

    expect(links.filter((l) => l.startsWith('u.js|function|go'))).toEqual([
      'u.js|function|go CALLS m.js|model|M new resolved @ 2:new M(x)',
      'u.js|function|go WRITES m.js|model|M document-operation resolved @ 2:new M(x).save()',
    ]);
    expect(unresolved).toEqual([]);
  });
});

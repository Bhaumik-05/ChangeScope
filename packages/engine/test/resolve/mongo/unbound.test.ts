import { describe, expect, it } from 'vitest';
import { covered, file } from '../helpers.ts';
import { indexed } from '../linked.ts';

// F11 T4: schemas and models that no module-level name holds. AC19.

const mongoose = `const mongoose = require('mongoose');\n`;
const S = 'const S = new mongoose.Schema({});\n';

describe('a model without a binding (AC19)', () => {
  it.each<[string, string, string, boolean]>([
    [
      'module.exports',
      `module.exports = mongoose.model('orders', S);`,
      "mongoose.model('orders', S)",
      true,
    ],
    [
      'export default',
      `export default mongoose.model('orders', S);`,
      "mongoose.model('orders', S)",
      true,
    ],
    [
      'a property of exports',
      `exports.Order = mongoose.model('orders', S);`,
      "mongoose.model('orders', S)",
      true,
    ],
    [
      'an exported object',
      `module.exports = { Order: mongoose.model('orders', S) };`,
      "mongoose.model('orders', S)",
      true,
    ],
    [
      'models.X ||',
      `module.exports = mongoose.models.orders || mongoose.model('orders', S);`,
      "mongoose.models.orders || mongoose.model('orders', S)",
      true,
    ],
    [
      'a function',
      `function make() { return mongoose.model('orders', S); }`,
      "mongoose.model('orders', S)",
      false,
    ],
    ['a statement', `mongoose.model('orders', S);`, "mongoose.model('orders', S)", false],
  ])('is named by its registered name, in %s', async (_, line, written, exported) => {
    const text = `${mongoose}${S}${line}`;
    const { keys, links, ofKind, unresolved } = await indexed([file('m.js', text)]);
    const [model] = ofKind('model');

    expect(keys('model', 'schema')).toEqual(['m.js|model|orders', 'm.js|schema|S']);
    expect(model).toMatchObject({
      name: 'orders',
      exported,
      details: { type: 'data-access', modelOrCollection: 'orders' },
    });
    expect(model && covered(text, model.range)).toBe(`3:${written}`);
    expect(links).toEqual([
      'm.js|model|orders USES_SCHEMA m.js|schema|S model-schema resolved @ 3:S',
    ]);
    expect(unresolved).toEqual([]);
  });

  it('keeps the name of a binding that is exported in the same statement', async () => {
    const { keys } = await indexed([
      file('m.js', `${mongoose}${S}const Order = (module.exports = mongoose.model('orders', S));`),
    ]);

    expect(keys('model', 'schema', 'variable')).toEqual(['m.js|model|Order', 'm.js|schema|S']);
  });

  it('is beside a variable that can hold another model', async () => {
    const { keys } = await indexed([
      file('m.js', `${mongoose}${S}const any = mongoose.models.Other || mongoose.model('M', S);`),
    ]);

    expect(keys('model', 'variable')).toEqual(['m.js|model|M', 'm.js|variable|any']);
  });

  it('is none when the registered name cannot be read, or without a schema', async () => {
    const { keys } = await indexed([
      file(
        'm.js',
        `${mongoose}exports.make = (name) => mongoose.model(name, new mongoose.Schema({}));
exports.find = () => mongoose.model('orders');`,
      ),
    ]);

    expect(keys('model', 'schema')).toEqual([]);
  });

  it('is numbered when one name is registered twice in a file', async () => {
    const { keys, index } = await indexed([
      file(
        'm.js',
        `${mongoose}exports.a = (c) => mongoose.model('A', new mongoose.Schema({ a: c }));
exports.b = (c) => mongoose.model('A', new mongoose.Schema({ b: c }));`,
      ),
    ]);

    expect(keys('model', 'schema')).toEqual([
      'm.js|model|A',
      'm.js|model|A#2',
      'm.js|schema|A.schema',
      'm.js|schema|A.schema#2',
    ]);
    expect(index.diagnostics).toEqual([]);
  });
});

describe('a schema without a binding (AC19)', () => {
  it('is named after the model whose call holds it', async () => {
    const text = `import mongoose from 'mongoose';
const Role = mongoose.model('roles', new mongoose.Schema({ name: String }));
export { Role };`;
    const { ofKind, keys, links } = await indexed([file('role.js', text)]);
    const [schema] = ofKind('schema');

    expect(keys('model', 'schema')).toEqual(['role.js|model|Role', 'role.js|schema|Role.schema']);
    expect(schema).toMatchObject({ name: 'Role.schema', exported: false });
    expect(schema && covered(text, schema.range)).toBe('2:new mongoose.Schema({ name: String })');
    expect(links).toEqual([
      'role.js|model|Role USES_SCHEMA role.js|schema|Role.schema model-schema resolved @ 2:new mongoose.Schema({ name: String })',
    ]);
  });

  it.each([
    ['module.exports', `${mongoose}module.exports = new mongoose.Schema({});`],
    ['export default', `import { Schema } from 'mongoose';\nexport default new Schema({});`],
  ])('is `default` in %s, and the model of another file is linked to it', async (_, text) => {
    const { keys, links, ofKind, unresolved } = await indexed([
      file('shape.js', text),
      file(
        'm.js',
        `import { model } from 'mongoose';
import Shape from './shape';
export const M = model('M', Shape);`,
      ),
    ]);

    expect(keys('model', 'schema')).toEqual(['m.js|model|M', 'shape.js|schema|default']);
    expect(ofKind('schema')[0]?.exported).toBe(true);
    expect(links).toEqual([
      'm.js|model|M USES_SCHEMA shape.js|schema|default model-schema resolved @ 3:Shape',
    ]);
    expect(unresolved).toEqual([]);
  });

  it('is none for a local value or another export', async () => {
    const { keys } = await indexed([
      file(
        'm.js',
        `${mongoose}exports.make = () => { const s = new mongoose.Schema({}); return s; };
exports.Shape = new mongoose.Schema({});`,
      ),
    ]);

    expect(keys('model', 'schema')).toEqual([]);
  });
});

describe('uses of a module that exports a model', () => {
  const model = file('order.js', `${mongoose}${S}module.exports = mongoose.model('Order', S);`);

  it('are linked to it, and no longer reported', async () => {
    const { links, unresolved } = await indexed([
      model,
      file(
        'u.js',
        `const Order = require('./order');
exports.make = () => new Order({});
exports.keep = () => [Order];
exports.now = () => new (require('./order'))({});`,
      ),
      file('index.js', `export { default as Order } from './order';`),
      file('far.js', `import { Order } from './index';\nexport const far = () => [Order];`),
    ]);

    expect(links).toEqual([
      'far.js|function|far REFERENCES order.js|model|Order reference resolved @ 2:Order',
      'order.js|model|Order USES_SCHEMA order.js|schema|S model-schema resolved @ 3:S',
      'u.js|function|keep REFERENCES order.js|model|Order reference resolved @ 3:Order',
      'u.js|function|make CALLS order.js|model|Order new resolved @ 2:new Order({})',
      "u.js|function|now CALLS order.js|model|Order new resolved @ 4:new (require('./order'))({})",
    ]);
    expect(unresolved).toEqual([]);
  });

  it('stay reported when the module exports something else without an entity', async () => {
    const { links, unresolved } = await indexed([
      file('other.js', `module.exports = wrap(1);`),
      file('u.js', `const other = require('./other');\nexports.go = () => [other];`),
    ]);

    expect(links).toEqual([]);
    expect(unresolved).toEqual(['no-entity u.js|function|go @ 2:other']);
  });
});

describe('what is used inside a schema or model without a binding', () => {
  it('is used by it, except for a call', async () => {
    const { links } = await indexed([
      file(
        'm.js',
        `${mongoose}const Item = new mongoose.Schema({});
function check() {}
function make() { return {}; }
module.exports = mongoose.model('M', new mongoose.Schema({ items: [Item], validate: check, a: make() }));`,
      ),
    ]);

    expect(links).toEqual([
      'm.js|file|m.js CALLS m.js|function|make call resolved @ 5:make()',
      'm.js|model|M USES_SCHEMA m.js|schema|M.schema model-schema resolved @ 5:new mongoose.Schema({ items: [Item], validate: check, a: make() })',
      'm.js|schema|M.schema REFERENCES m.js|function|check reference resolved @ 5:check',
      'm.js|schema|M.schema REFERENCES m.js|schema|Item reference resolved @ 5:Item',
    ]);
  });
});

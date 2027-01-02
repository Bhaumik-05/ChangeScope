import { describe, expect, it } from 'vitest';
import { parseSources } from '../../../src/index.ts';
import { commitSha, file } from '../helpers.ts';
import { indexed } from '../linked.ts';

// F11 T3: schemas and models that a module-level name holds, and USES_SCHEMA. AC19 (bound names,
// project classes named alike) and AC29.

/** The links of one type. */
const only = (links: string[], type: string) => links.filter((l) => l.includes(` ${type} `));

describe('a schema and a model (AC19)', () => {
  const text = `import { model, Schema } from 'mongoose';
const OrderSchema = new Schema({ sku: String });
export const Order = model('orders', OrderSchema);
`;

  it('take the place of the variables that hold them, and change nothing else of them', async () => {
    const files = [file('order.ts', text)];
    const before = await parseSources({
      commitSha,
      packages: [{ folder: '.', layer: 'unclassified' }],
      files,
    });
    const variable = (name: string) => before.entities.find((e) => e.name === name);
    const { ofKind, keys, links } = await indexed(files);

    expect(keys('variable')).toEqual([]);
    expect(ofKind('schema', 'model')).toEqual([
      {
        ...variable('Order'),
        id: `${commitSha}:.|order.ts|model|Order`,
        key: '.|order.ts|model|Order',
        kind: 'model',
        // The registered name, not that of the binding.
        details: { type: 'data-access', modelOrCollection: 'orders' },
      },
      {
        ...variable('OrderSchema'),
        id: `${commitSha}:.|order.ts|schema|OrderSchema`,
        key: '.|order.ts|schema|OrderSchema',
        kind: 'schema',
      },
    ]);
    expect(links).toEqual([
      'order.ts|model|Order USES_SCHEMA order.ts|schema|OrderSchema model-schema resolved @ 3:OrderSchema',
    ]);
  });

  /** Each holds the schema `S` and the model `M`; the last line is the model. */
  it.each<[string, string, Record<string, string>?]>([
    [
      'type arguments and assertions',
      `import { model, Schema } from 'mongoose';
const S = new Schema<{ a: string }>({}) as Schema;
const M = model<{ a: string }>('M', S as never);`,
    ],
    [
      'a default import',
      `import mongoose from 'mongoose';
const S = new mongoose.Schema({});
const M = mongoose.model('M', S);`,
    ],
    [
      'a namespace import, and no new',
      `import * as mongoose from 'mongoose';
const S = mongoose.Schema({});
const M = mongoose.model('M', S);`,
    ],
    [
      'names given to the imports',
      `import { model as define, Schema as Shape } from 'mongoose';
const S = new Shape({});
const M = define('M', S);`,
    ],
    [
      'require',
      `const mongoose = require('mongoose');
const S = new mongoose.Schema({});
const M = mongoose.model('M', S);`,
    ],
    [
      'a destructured require',
      `const { Schema, model } = require('mongoose');
const S = new Schema({});
const M = model('M', S);`,
    ],
    [
      'a destructured name',
      `const mongoose = require('mongoose');
const { Schema: Shape, model } = mongoose;
const S = new Shape({});
const M = model('M', S);`,
    ],
    [
      'a var that holds a member',
      `var mongoose = require('mongoose');
var Schema = mongoose.Schema;
var S = new Schema({});
var M = mongoose.model('M', S);`,
    ],
    [
      'a variable that is given the package later',
      `let mongoose;
mongoose = require('mongoose');
const S = new mongoose.Schema({});
const M = mongoose.model('M', S);`,
    ],
    [
      'a model that may be registered already',
      `import mongoose from 'mongoose';
const S = new mongoose.Schema({});
const M = mongoose.models.M || mongoose.model('M', S);`,
    ],
    [
      'the same with ??, a key and a type',
      `import mongoose, { type Model } from 'mongoose';
const S = new mongoose.Schema({});
const M = (mongoose.models['M'] as Model<unknown>) ?? mongoose.model('M', S);`,
    ],
    [
      'a connection',
      `import mongoose from 'mongoose';
const connection = mongoose.createConnection('mongodb://db');
const S = new mongoose.Schema({});
const M = connection.model('M', S);`,
    ],
    [
      'names passed on by a module',
      `import { model, Schema } from './db';
const S = new Schema({});
const M = model('M', S);`,
      { 'db.ts': `export { model, Schema } from 'mongoose';` },
    ],
    [
      'a package passed on whole',
      `const mongoose = require('./db');
const S = new mongoose.Schema({});
const M = mongoose.model('M', S);`,
      { 'db.js': `module.exports = require('mongoose');` },
    ],
    [
      'a package passed on with other names',
      `import { model, Schema } from './db';
const S = new Schema({});
const M = model('M', S);`,
      { 'db.ts': `export * from 'mongoose';\nexport const uri = 'x';` },
    ],
    [
      'a connection of another module',
      `import { Schema } from 'mongoose';
import { db } from './db';
const S = new Schema({});
const M = db.model('M', S);`,
      {
        'db.ts': `import mongoose from 'mongoose';\nexport const db = mongoose.createConnection('');`,
      },
    ],
  ])('are found through %s', async (_, source, others = {}) => {
    const files = [
      file('m.ts', source),
      ...Object.entries(others).map(([path, other]) => file(path, other)),
    ];
    const { keys, links, ofKind } = await indexed(files);
    const line = source.split('\n').length;

    expect(keys('schema', 'model')).toEqual(['m.ts|model|M', 'm.ts|schema|S']);
    expect(ofKind('model')[0]?.details).toEqual({ type: 'data-access', modelOrCollection: 'M' });
    expect(only(links, 'USES_SCHEMA')).toEqual([
      `m.ts|model|M USES_SCHEMA m.ts|schema|S model-schema resolved @ ${line}:S`,
    ]);
    expect(links.filter((l) => l.startsWith('m.ts|model|M REFERENCES m.ts|schema|S '))).toEqual([]);
  });

  it('names a model after its binding when the registered name cannot be read', async () => {
    const { ofKind } = await indexed([
      file(
        'm.ts',
        `import { model, Schema } from 'mongoose';
export const M = model(process.env.NAME, new Schema({}));`,
      ),
    ]);

    expect(ofKind('model').map((e) => e.details)).toEqual([
      { type: 'data-access', modelOrCollection: 'M' },
    ]);
  });

  it('links a schema of another file, and every importer of the model', async () => {
    const { links } = await indexed([
      file('shape.ts', `import { Schema } from 'mongoose';\nexport const Shape = new Schema({});`),
      file(
        'order.ts',
        `import { model } from 'mongoose';
import { Shape } from './shape';
export const Order = model('Order', Shape);`,
      ),
      file('index.ts', `export { Order } from './order';`),
      file('near.ts', `import { Order } from './order';\nexport const near = () => [Order];`),
      file('far.ts', `import { Order } from './index';\nexport const far = () => [Order];`),
    ]);

    expect(links).toEqual([
      'far.ts|function|far REFERENCES order.ts|model|Order reference resolved @ 2:Order',
      'near.ts|function|near REFERENCES order.ts|model|Order reference resolved @ 2:Order',
      'order.ts|model|Order USES_SCHEMA shape.ts|schema|Shape model-schema resolved @ 3:Shape',
    ]);
  });

  it('keeps the other uses of a schema as they are', async () => {
    const { links } = await indexed([
      file(
        'm.ts',
        `import { model, Schema } from 'mongoose';
const Item = new Schema({});
const S = new Schema({ items: [Item] });
const M = model('M', S, S.options);`,
      ),
    ]);

    expect(links).toEqual([
      'm.ts|model|M REFERENCES m.ts|schema|S reference resolved @ 4:S',
      'm.ts|model|M USES_SCHEMA m.ts|schema|S model-schema resolved @ 4:S',
      'm.ts|schema|S REFERENCES m.ts|schema|Item reference resolved @ 3:Item',
    ]);
  });
});

describe('what is no schema or model (AC19, must not)', () => {
  it.each<[string, string, Record<string, string>?]>([
    [
      'a class and a function of the project',
      `class Schema {}
function model(name: string, schema: Schema) { return schema; }
export const S = new Schema();
export const M = model('M', S);`,
    ],
    [
      'the same from another module',
      `import { model, Schema } from './own';
export const S = new Schema();
export const M = model('M', S);`,
      {
        'own.ts': `export class Schema {}\nexport function model(name: string, s: Schema) { return s; }`,
      },
    ],
    [
      'names of another package',
      `import { model, Schema } from 'joi';
export const S = new Schema({});
export const M = model('M', S);`,
    ],
    [
      'a name that is set again',
      `import mongoose from 'mongoose';
import joi from 'joi';
let Schema = mongoose.Schema;
Schema = joi.Schema;
export const S = new Schema({});`,
    ],
    [
      'names that two packages can give',
      `import { model, Schema } from './both';
export const S = new Schema({});
export const M = model('M', S);`,
      { 'both.ts': `export * from 'mongoose';\nexport * from 'joi';` },
    ],
    [
      'a name that a module of the project gives beside the package',
      `import { Schema } from './both';
export const S = new Schema({});`,
      {
        'both.ts': `export * from 'mongoose';\nexport * from './own';`,
        'own.ts': `export class Schema {}`,
      },
    ],
    [
      'a member that is computed',
      `import mongoose from 'mongoose';
const key: string = 'Schema';
export const S = new mongoose[key]({});`,
    ],
    [
      'a lookup by name',
      `import mongoose from 'mongoose';
export const A = mongoose.model('M');
export const B = mongoose.models.M;`,
    ],
    [
      'two different names',
      `import mongoose from 'mongoose';
export const M = mongoose.models.Other || mongoose.model('M', undefined);`,
    ],
    [
      'a parameter without a type',
      `export function make(mongoose) {
  const S = new mongoose.Schema({});
  return mongoose.model('M', S);
}`,
    ],
  ])('%s', async (_, source, others = {}) => {
    const { keys, links } = await indexed([
      file('m.ts', source),
      ...Object.entries(others).map(([path, other]) => file(path, other)),
    ]);

    expect(keys('schema', 'model')).toEqual([]);
    expect(only(links, 'USES_SCHEMA')).toEqual([]);
  });
});

describe('names that are declared twice (AC29)', () => {
  it('names the new entities when the schema of a model is defined twice', async () => {
    const { keys, links, unresolved, index } = await indexed([
      file(
        'm.js',
        `const { model, Schema } = require('mongoose');
var S = new Schema({ a: String });
var S = new Schema({ b: String });
const M = model('M', S);`,
      ),
    ]);

    expect(keys('schema', 'model')).toEqual(['m.js|model|M', 'm.js|schema|S', 'm.js|schema|S#2']);
    expect(only(links, 'USES_SCHEMA')).toEqual([]);
    expect(unresolved).toEqual(['ambiguous m.js|model|M @ 4:S | m.js|schema|S | m.js|schema|S#2']);
    expect(index.diagnostics).toEqual([]);
  });

  it('numbers the names of a file again', async () => {
    const { ofKind, unresolved, index } = await indexed([
      file(
        'm.js',
        `const { Schema } = require('mongoose');
var S = new Schema({});
var S = 1;
var S = 2;
exports.use = () => S;`,
      ),
    ]);

    // The first `S` was a variable, so the others were `S#2` and `S#3`.
    expect(
      ofKind('schema', 'variable')
        .filter((e) => e.name === 'S')
        .map((e) => `${e.key} ${e.range.startLine}`),
    ).toEqual(['.|m.js|schema|S 2', '.|m.js|variable|S 3', '.|m.js|variable|S#2 4']);
    expect(unresolved).toEqual([
      'ambiguous m.js|function|use @ 5:S | m.js|schema|S | m.js|variable|S | m.js|variable|S#2',
    ]);
    expect(index.diagnostics).toEqual([]);
  });
});

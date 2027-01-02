import { describe, expect, it } from 'vitest';
import { covered, file } from '../helpers.ts';
import { indexed } from '../linked.ts';

// F11 T27: a schema in a local `const` that is given to a `model` call. AC31.

const head = `import mongoose, { Schema } from 'mongoose';\n`;
/** The schemas with what they cover, and every link from or to a model or schema. */
async function found(text: string) {
  const source = `${head}${text}`;
  const { ofKind, links, unresolved, index } = await indexed([file('m.ts', source)]);
  return {
    schemas: ofKind('schema').map((e) => `${e.name} ${covered(source, e.range)}`),
    links: links.filter((l) => /\|(schema|model)\|/.test(l)),
    unresolved,
    dangling: index.diagnostics,
  };
}
const uses = (model: string, schema: string, at: string) =>
  `m.ts|model|${model} USES_SCHEMA m.ts|schema|${schema} model-schema resolved @ ${at}`;
const clean = { unresolved: [], dangling: [] };

describe('a schema in a local const (AC31)', () => {
  it.each<[string, string, string, string]>([
    [
      'a function',
      `function make() {
  const schema = new Schema({ a: String }, { timestamps: true });
  schema.index({ a: 1 });
  return mongoose.model('X', schema);
}`,
      '3:new Schema({ a: String }, { timestamps: true })',
      '5:schema',
    ],
    [
      'models.X ??',
      `export const make = (mongoose: typeof import('mongoose')) => {
  const schema = new Schema<X>({ a: String });
  return mongoose.models.X ?? mongoose.model<X>('X', schema);
};`,
      '3:new Schema<X>({ a: String })',
      '4:schema',
    ],
    [
      'an inner block',
      `function make(again) {
  const schema = new mongoose.Schema({ a: String }) as any;
  if (again) { return mongoose.model('X', schema as any); }
}`,
      '3:new mongoose.Schema({ a: String })',
      '4:schema',
    ],
    [
      'a call without new',
      `class Db { make() { const schema = Schema({ a: String }); mongoose.model('X', schema); } }`,
      '2:Schema({ a: String })',
      '2:schema',
    ],
  ])('is the schema of the model, in %s', async (_, text, written, at) => {
    expect(await found(text)).toEqual({
      schemas: [`X.schema ${written}`],
      links: [uses('X', 'X.schema', at)],
      ...clean,
    });
  });

  it('is named after the binding of a model that has one', async () => {
    const { schemas } = await found(
      `const Model1 = mongoose.model('X', new Schema({ b: String }));
function make() { const schema = new Schema({ a: String }); exports.Y = mongoose.model('Y', schema); }`,
    );

    expect(schemas).toEqual([
      'Model1.schema 2:new Schema({ b: String })',
      'Y.schema 3:new Schema({ a: String })',
    ]);
  });

  it('is one entity for two models, named after the one that is written first', async () => {
    expect(
      await found(`function make() {
  const schema = new Schema({ a: String });
  const first = mongoose.model('B', schema);
  return [first, mongoose.model('A', schema)];
}`),
    ).toEqual({
      schemas: ['B.schema 3:new Schema({ a: String })'],
      links: [uses('A', 'B.schema', '5:schema'), uses('B', 'B.schema', '4:schema')],
      ...clean,
    });
  });

  it('is apart from one of the same name in another function', async () => {
    const make = (name: string) =>
      `function make${name}() { const schema = new Schema({}); return mongoose.model('${name}', schema); }`;
    const { schemas, links } = await found(`${make('A')}\n${make('B')}`);

    expect(schemas).toEqual(['A.schema 2:new Schema({})', 'B.schema 3:new Schema({})']);
    expect(links).toEqual([uses('A', 'A.schema', '2:schema'), uses('B', 'B.schema', '3:schema')]);
  });

  it('is where the uses that are written in it start from', async () => {
    const { links } = await found(`const KINDS = ['a'];
function make() {
  const schema = new Schema({ a: { enum: KINDS } });
  return mongoose.model('X', schema);
}`);

    expect(links).toEqual([
      uses('X', 'X.schema', '5:schema'),
      'm.ts|schema|X.schema REFERENCES m.ts|variable|KINDS reference resolved @ 4:KINDS',
    ]);
  });

  it.each([
    ['a let', `function make() { let s = new Schema({}); return mongoose.model('X', s); }`],
    ['a var', `function make() { var s = new Schema({}); return mongoose.model('X', s); }`],
    [
      'a const of an outer function',
      `function outer() { const s = new Schema({}); return () => mongoose.model('X', s); }`,
    ],
    ['a parameter', `function make(s = new Schema({})) { return mongoose.model('X', s); }`],
    [
      'what a function gives',
      `function make(f) { const s = f(new Schema({})); return mongoose.model('X', s); }`,
    ],
    [
      'an inner const of the same name',
      `function make(s) { { const s = new Schema({}); } return mongoose.model('X', s); }`,
    ],
    [
      'a project class',
      `class Own { } function make() { const s = new Own(); return mongoose.model('X', s); }`,
    ],
  ])('is not %s', async (_, text) => {
    expect(await found(text)).toEqual({ schemas: [], links: [], ...clean });
  });

  it('is not one that is only used inside another schema', async () => {
    expect(
      await found(`function make() {
  const part = new Schema({ b: String });
  const schema = new Schema({ part });
  return mongoose.model('X', schema);
}`),
    ).toEqual({
      schemas: ['X.schema 4:new Schema({ part })'],
      links: [uses('X', 'X.schema', '5:schema')],
      ...clean,
    });
  });
});

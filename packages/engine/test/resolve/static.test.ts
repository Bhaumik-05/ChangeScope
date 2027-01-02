import { describe, expect, it } from 'vitest';
import { file } from './helpers.ts';
import { indexed } from './linked.ts';

// F11 T5: "Static values" of the spec, seen through the registered name of a model. Where the name
// cannot be read, a model has the name of its binding, `M`.

/** The registered name of `M`, when the sample gives it as `NAME`. */
async function nameOf(source: string, others: Record<string, string> = {}) {
  const { ofKind } = await indexed([
    file('m.ts', `import mongoose from 'mongoose';\n${source}`),
    ...Object.entries(others).map(([path, text]) => file(path, text)),
  ]);
  return ofKind('model').map((e) => e.details);
}
const registered = (name: string) => [{ type: 'data-access', modelOrCollection: name }];
const model = (name: string) => `const M = mongoose.model(${name}, new mongoose.Schema({}));`;
/** `c0 = 'orders'`, and each next constant is the one before it. */
const chain = (last: number) =>
  Array.from({ length: last + 1 }, (_, i) => `const c${i} = ${i ? `c${i - 1}` : "'orders'"};`);

describe('a static value', () => {
  it.each<[string, string, Record<string, string>?]>([
    ['a template without parts', model('`orders`')],
    ['a template and +', `const a = 'or';\n${model(`\`\${a}de\` + 'rs'`)}`],
    ['a let that is not set again', `let name = 'orders';\n${model('name')}`],
    [
      'an imported constant',
      `import { NAME } from './names';\n${model('NAME')}`,
      { 'names.ts': `export const NAME = 'orders';` },
    ],
    [
      'a default export',
      `import name from './names';\n${model('name')}`,
      { 'names.ts': `export default 'orders';` },
    ],
    [
      'a member of an imported module',
      `import * as names from './names';\n${model('names.NAME')}`,
      { 'names.ts': `export const NAME = 'orders';` },
    ],
    ['a member of an object', `const N = { a: { b: 'orders' } } as const;\n${model("N.a['b']")}`],
    [
      'a member of an object with a type',
      `const N: Record<string, string> = { order: 'orders' };\n${model('N.order')}`,
    ],
    ['a name taken from an object', `const { a: n } = { a: 'orders' };\n${model('n')}`],
    ['a member of an enum', `enum N { Order = 'orders' }\n${model('N.Order')}`],
    ['a function', `const nameOf = (x: string) => \`\${x}s\`;\n${model("nameOf('order')")}`],
    [
      'a function with a default and a body',
      `function nameOf(x: string, end = 's') { return x + end; }\n${model("nameOf('order')")}`,
    ],
    ['String and encodeURIComponent', model("String(encodeURIComponent('orders'))")],
    ['equal alternatives', `declare const a: boolean;\n${model("a ? 'orders' : 'orders'")}`],
    ['a fallback of the environment', model("process.env.NAME ?? 'orders'")],
    ['10 steps', `${chain(9).join('\n')}\n${model('c9')}`],
  ])('is read from %s', async (_, source, others) => {
    expect(await nameOf(source, others)).toEqual(registered('orders'));
  });

  it.each([
    ['in its declaration', `name = 'orders';`],
    ['in the constructor', `name; constructor() { this.name = 'orders'; }`],
  ])('is read from a field that is set once, %s', async (_, members) => {
    const { keys } = await indexed([
      file(
        'm.js',
        `const mongoose = require('mongoose');
class Db { ${members}
  make() { return mongoose.model(this.name, new mongoose.Schema({})); } }`,
      ),
    ]);

    expect(keys('model')).toEqual(['m.js|model|orders']);
  });

  it.each<[string, string]>([
    ['a let that is set again', `let name = 'orders';\nname = 'items';\n${model('name')}`],
    ['a member that is assigned', `const N = { a: 'orders' };\nN.a = 'items';\n${model('N.a')}`],
    [
      'a member that a function assigns',
      `const N = { a: 'orders' };\nfunction f() { N.a = 'items'; }\n${model('N.a')}`,
    ],
    ['a member after a spread', `const N = { a: 'orders', ...other };\n${model('N.a')}`],
    ['different alternatives', `declare const a: boolean;\n${model("a ? 'orders' : 'items'")}`],
    ['a fallback of something else', `declare const a: string;\n${model("a || 'orders'")}`],
    ['the environment alone', model('process.env.NAME')],
    ['the environment in a part', model(`\`\${process.env.PREFIX}orders\``)],
    ['a cycle', `const a: string = b;\nconst b: string = a;\n${model('a')}`],
    ['11 steps', `${chain(10).join('\n')}\n${model('c10')}`],
    ['a function that does more', `function f() { log(); return 'orders'; }\n${model('f()')}`],
    ['a missing argument', `const f = (x?: string) => x;\n${model('f()')}`],
  ])('is not read from %s', async (_, source) => {
    expect(await nameOf(source)).toEqual(registered('M'));
  });

  it('adds numbers, and reads a function named String as what it is', async () => {
    expect(await nameOf(model(`\`v\${1 + 2}\``))).toEqual(registered('v3'));
    expect(
      await nameOf(`function String(x: string) { return x + 1; }\n${model("String('v')")}`),
    ).toEqual(registered('v1'));
  });

  it('is not read from a field that is set twice', async () => {
    const { keys } = await indexed([
      file(
        'm.js',
        `const mongoose = require('mongoose');
class Db { name = 'orders'; constructor() { this.name = 'items'; }
  make() { return mongoose.model(this.name, new mongoose.Schema({})); } }`,
      ),
    ]);

    expect(keys('model')).toEqual([]);
  });

  it('ends for a value with very many ways to read it', { timeout: 10_000 }, async () => {
    const lines = Array.from(
      { length: 9 },
      (_, i) => `const a${i + 1} = ${Array(12).fill(`a${i}`).join(' + ')};`,
    );

    expect(await nameOf(`const a0 = 'x';\n${lines.join('\n')}\n${model('a9')}`)).toEqual(
      registered('M'),
    );
  });
});

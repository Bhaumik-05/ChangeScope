import { describe, expect, it } from 'vitest';
import { file, resolve } from './helpers.ts';

// F04: what verification found. Every expected link and unresolved entry is worked out by hand.

const f = (path: string, ...lines: string[]) => file(path, `${lines.join('\n')}\n`);

/** `TYPE source -> target` for each link that is not an `IMPORTS`. */
const pairs = (links: string[]) =>
  links.map((link) => link.replace(/ (?:call|new|reference|jsx|hook|extends) @ .*$/s, ''));

/** The links of `u`, the reports and the external count. */
async function found(...files: ReturnType<typeof file>[]) {
  const { links, unresolved, output } = await resolve(files, ['.'], {
    configs: { 'package.json': '{"dependencies":{"mongoose":"8","redux":"5"}}' },
  });
  return {
    links: pairs(links).filter((link) => / u\.[jt]sx?\|/.test(link)),
    unresolved,
    external: output.externalCallCount,
  };
}

describe('two `export *` with one name, passed on by name', () => {
  const clash = [
    f('a.js', 'export class Store { get() {} }'),
    f('b.js', 'export class Store { get() {} }'),
    f('all.js', "export * from './a';", "export * from './b';"),
  ];

  it.each([
    ['`export … from`', ["export { Store } from './all';"]],
    ['an import and a list', ["import { Store } from './all';", 'export { Store };']],
  ])('links neither through %s', async (_, index) => {
    const { links } = await found(
      ...clash,
      f('index.js', ...index),
      f(
        'u.js',
        "import { Store } from './index';",
        'export function run() { const s = new Store(); s.get(); Store.make(); }',
        'export class Mine extends Store { own() { this.get(); super.get(); } }',
      ),
    );

    expect(links).toEqual([]);
  });
});

describe('a rest or array element of a required module', () => {
  const m = f(
    'm.js',
    'exports.a = function a() {};',
    'exports.format = function format() {};',
    'exports.rest = function rest() {};',
    'exports.first = function first() {};',
  );

  it('is not the export that happens to have its name', async () => {
    const { links } = await found(
      m,
      f(
        'u.js',
        "const { a, ...rest } = require('./m');",
        "const [first] = require('./m');",
        'export function run() { rest(); first(); }',
      ),
    );

    expect(links.filter((link) => /\|function\|(rest|first|a)$/.test(link))).toEqual([]);
  });

  it('leaves a member of the rest to the export that it names', async () => {
    const { links, external } = await found(
      m,
      f(
        'u.js',
        "const { a, ...rest } = require('./m');",
        'export function run() { rest.format(); }',
      ),
    );

    expect(links).toEqual(['CALLS u.js|function|run -> m.js|function|format']);
    expect(external).toBe(0);
  });
});

describe('a value that can be either of two things', () => {
  const classes = f('c.js', 'export class A { send() {} }', 'export class B { send() {} }');
  const objects = f(
    's.js',
    'export const real = { send() {} };',
    'export const mock = { send() {} };',
  );

  it.each([
    ['a ternary of objects', ['const api = x ? real : mock; api.send();'], 'api'],
    [
      'either of two objects',
      ['const api = x || mock; const other = x ? api : real; other.send();'],
      'other',
    ],
    ['a `let` set again', ['let t = new A(); if (x) t = new B(); t.send();'], 't'],
    [
      'a `var` declared twice',
      ['if (x) { var t = new A(); } else { var t = new B(); } t.send();'],
      't',
    ],
    ['an object set again', ['let api = real; if (x) api = mock; api.send();'], 'api'],
  ])('is ambiguous for %s, with no link to either', async (_, body, name) => {
    const { links, unresolved, external } = await found(
      classes,
      objects,
      f(
        'u.js',
        "import { A, B } from './c';",
        "import { real, mock } from './s';",
        `export function run(x) { ${body.join(' ')} }`,
      ),
    );

    expect(links.filter((link) => /-> \S+\|method\|/.test(link))).toEqual([]);
    expect(unresolved.map((u) => u.split(' | ')[0])).toEqual(['ambiguous']);
    expect(unresolved[0]).toContain(`${name}.send()`);
    expect(unresolved[0]?.split(' | ')).toHaveLength(4);
    expect(external).toBe(0);
  });

  it('is ambiguous for a field or a module variable set again elsewhere', async () => {
    const { links, unresolved } = await found(
      classes,
      f(
        'u.js',
        "import { A, B } from './c';",
        'let store = new A();',
        'export function init() { store = new B(); }',
        'export function read() { store.send(); }',
        'export class N { client = new A(); use() { this.client = new B(); } run() { this.client.send(); } }',
      ),
    );

    expect(links.filter((link) => /-> \S+\|method\|/.test(link))).toEqual([]);
    expect(unresolved.map((u) => u.split(' | ').slice(2))).toEqual([
      ['c.js|method|A.send', 'c.js|method|B.send'],
      ['c.js|method|A.send', 'c.js|method|B.send'],
    ]);
  });

  it('still links a value that can only be of one type', async () => {
    const { links, unresolved } = await found(
      classes,
      f(
        'u.js',
        "import { A } from './c';",
        'export function run(x) { let t = null; t = new A(); if (x) t = new A(); t.send(); }',
      ),
    );

    expect(links).toContain('CALLS u.js|function|run -> c.js|method|A.send');
    expect(unresolved).toEqual([]);
  });
});

describe('`this` that is not the instance of the class around it', () => {
  it.each([
    ['a method of an object literal', 'make() { return { save() {}, run() { this.save(); } }; }'],
    ['a plain function', 'make(xs, o) { xs.forEach(function () { this.save(); }, o); }'],
    ['a function of an object literal', 'make() { return { run: function () { this.save(); } }; }'],
  ])('is not linked from %s', async (_, method) => {
    const { links } = await found(
      f('u.js', 'export class Repo {', '  save() {}', `  ${method}`, '}'),
    );

    expect(links.filter((link) => link.endsWith('|method|Repo.save'))).toEqual([]);
  });

  it('is still the class in a method, an arrow function and a field', async () => {
    const { links, unresolved } = await found(
      f(
        'u.js',
        'export class Repo {',
        '  save() {}',
        '  one() { [1].forEach(() => this.save()); }',
        '  two = () => this.save();',
        '  static { this.make(); }',
        '  static make() {}',
        '}',
      ),
    );

    const called = links.filter((link) => link.startsWith('CALLS'));
    expect(called.map((link) => link.split(' -> ')[1]).sort()).toEqual([
      'u.js|method|Repo.make',
      'u.js|method|Repo.save',
      'u.js|method|Repo.save',
    ]);
    expect(unresolved).toEqual([]);
  });
});

describe('`import()` without `await`', () => {
  const x = f('x.js', 'export function foo() {}');

  it.each([
    ['a binding', "const p = import('./x'); p.foo(); p.foo;"],
    ['the call itself', "import('./x').foo();"],
    ['a destructuring', "const { foo } = import('./x'); foo();"],
  ])('is a promise, not the module, for %s', async (_, body) => {
    const { links } = await found(x, f('u.js', `export function g() { ${body} }`));

    expect(links).toEqual([]);
  });

  it('is the module with `await`, in parentheses too', async () => {
    const { links } = await found(
      x,
      f(
        'u.js',
        "export async function g() { const m = await (import('./x')); m.foo(); }",
        "export async function h() { const { foo } = await import('./x'); foo(); }",
      ),
    );

    expect(links.sort()).toEqual([
      'CALLS u.js|function|g -> x.js|function|foo',
      'CALLS u.js|function|h -> x.js|function|foo',
    ]);
  });
});

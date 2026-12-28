import { describe, expect, it } from 'vitest';
import { file, resolve } from './helpers.ts';

// F04: the follow-ups and known limitations fixed before F04 is verified. Every expected link and
// unresolved entry is worked out by hand.

const f = (path: string, ...lines: string[]) => file(path, `${lines.join('\n')}\n`);

/** The links and reports whose source is in `u`, without rule and evidence. */
async function found(...files: ReturnType<typeof file>[]) {
  const { links, unresolved, output } = await resolve(files, ['.'], {
    configs: { 'package.json': '{"dependencies":{"react":"19","lodash":"4"}}' },
  });
  return {
    links: links
      .filter((link) => / u\.[jt]sx?\|/.test(link))
      .map((link) => link.replace(/ (?:call|new|reference|jsx) @ .*$/s, '')),
    unresolved: unresolved.filter((each) => / \| u\.[jt]sx?\|/.test(each)),
    external: output.externalCallCount,
  };
}

const go = (target: string) => `CALLS u.js|function|go -> ${target}`;

describe('a property set on an exported object', () => {
  const use = f('u.js', "const { find } = require('./m');", 'function go() { find(); }');

  it('is no export of the module', async () => {
    const { links, unresolved } = await found(
      f(
        'm.js',
        'function helper() {}',
        'module.exports.defaults = {};',
        'module.exports.defaults.find = helper;',
      ),
      use,
    );

    expect(links).toEqual([]);
    expect(unresolved).toEqual(["unknown-export | u.js|file|u.js @ 1:require('./m')"]);
  });

  it.each(['module.exports.find', 'exports.find'])('leaves `%s` an export', async (target) => {
    const { links, unresolved } = await found(
      f('m.js', 'function helper() {}', `${target} = helper;`),
      use,
    );

    expect(links).toEqual([go('m.js|function|helper')]);
    expect(unresolved).toEqual([]);
  });
});

describe('a property and a spread that give one name', () => {
  it.each([
    ['the later spread', '{ send: fake, ...o }', 'real'],
    ['the later property', '{ ...o, send: fake }', 'fake'],
    ['the property, when the spread has not the name', '{ send: fake, ...other }', 'fake'],
    ['the last of two spreads after it', '{ send: fake, ...o, ...o2 }', 'last'],
  ])('is %s', async (_, object, target) => {
    const { links } = await found(
      f(
        'u.js',
        'function real() {}',
        'function fake() {}',
        'function last() {}',
        'const o = { send: real };',
        'const o2 = { send: last };',
        'const other = { stop: real };',
        `const api = ${object};`,
        'function go() { api.send(); }',
      ),
    );

    expect(links.filter((link) => link.startsWith('CALLS'))).toEqual([
      go(`u.js|function|${target}`),
    ]);
  });
});

describe('`Object.assign` on the exports', () => {
  it.each([
    ['module.exports', []],
    ['exports', []],
    ['module.exports', ['module.exports = { b() {} };']],
  ])('of `%s` adds the names of an object literal, after %j', async (target, before) => {
    const { links, unresolved } = await found(
      f(
        'm.js',
        'function a() {}',
        'function c() {}',
        ...before,
        `Object.assign(${target}, { a, d: c });`,
      ),
      f(
        'u.js',
        "const { a } = require('./m');",
        "const m = require('./m');",
        'function go() { a(); m.d(); }',
      ),
    );

    expect(links).toEqual([go('m.js|function|a'), go('m.js|function|c')]);
    expect(unresolved).toEqual([]);
  });

  it('reports a name that it does not add, and a method that has no entity', async () => {
    const { links, unresolved } = await found(
      f('m.js', 'function a() {}', 'Object.assign(module.exports, { a, list() {} });'),
      f('u.js', "const { z, list } = require('./m');", 'function go() { list(); }'),
    );

    expect(links).toEqual([]);
    expect(unresolved).toEqual([
      'no-entity | u.js|function|go @ 2:list()',
      "unknown-export | u.js|file|u.js @ 1:require('./m')",
    ]);
  });

  it('on another object exports nothing', async () => {
    const { links, unresolved } = await found(
      f('m.js', 'function a() {}', 'const o = {};', 'Object.assign(o, { a });', 'exports.o = o;'),
      f('u.js', "const { a } = require('./m');", 'function go() { a(); }'),
    );

    expect(links).toEqual([]);
    expect(unresolved).toEqual(["unknown-export | u.js|file|u.js @ 1:require('./m')"]);
  });
});

describe('exports in a block or joined by commas', () => {
  const use = f(
    'u.js',
    "const { a, b } = require('./m');",
    "const m = require('./m');",
    'function go() { a(); m.b(); }',
  );

  it.each([
    ['one after another', ['exports.a = a;', 'exports.b = b;']],
    ['joined by commas', ['exports.a = a, exports.b = b;']],
    ['in an `if`', ['if (process.env.X) { exports.a = a; exports.b = b; }']],
    ['in an `if` with no braces', ['exports.a = a;', 'if (process.env.X) module.exports.b = b;']],
    ['in a `try`', ['try { exports.a = a; } finally { exports.b = b, 0; }']],
    [
      'in a block, as a whole',
      ["if (typeof module !== 'undefined') { module.exports = { a, b }; }"],
    ],
    [
      'added to a whole',
      ['module.exports = { a };', 'if (process.env.X) { module.exports.b = b; }'],
    ],
    ['joined after a whole', ['module.exports = { a }, module.exports.b = b;']],
  ])('%s are linked', async (_, exported) => {
    const { links, unresolved } = await found(
      f('m.js', 'function a() {}', 'function b() {}', ...exported),
      use,
    );

    expect(links).toEqual([go('m.js|function|a'), go('m.js|function|b')]);
    expect(unresolved).toEqual([]);
  });

  it('that a function sets when it is called are not read', async () => {
    const { links } = await found(
      f('m.js', 'function a() {}', 'function b() {}', 'function init() { exports.a = a; }'),
      use,
    );

    expect(links).toEqual([]);
  });

  const either = ['ambiguous', 'm.js|function|a', 'm.js|function|b'];
  const parts = (reports: string[]) =>
    reports.map((each) => each.split(' | ')).map(([reason, , ...rest]) => [reason, ...rest]);

  it.each([
    ['two branches', ['if (x) { exports.f = a; } else { exports.f = b; }']],
    ['a branch after it', ['exports.f = a;', 'if (x) exports.f = b;']],
    ['a branch after a whole', ['module.exports = { f: a };', 'if (x) module.exports.f = b;']],
    ['two wholes', ['if (x) module.exports = { f: a };', 'else module.exports = { f: b };']],
    ['a whole in a branch', ['exports.f = a;', 'if (x) module.exports = { f: b };']],
  ])('that give one name two values by %s are ambiguous', async (_, exported) => {
    const { links, unresolved, external } = await found(
      f('m.js', 'function a() {}', 'function b() {}', ...exported),
      f(
        'u.js',
        "const { f } = require('./m');",
        "const m = require('./m');",
        'function go() { f(); m.f(); }',
      ),
    );

    expect(links).toEqual([]);
    expect(parts(unresolved)).toEqual([either, either]);
    expect(external).toBe(0);
  });

  it('that give the module itself two values are ambiguous', async () => {
    const { links, unresolved } = await found(
      f(
        'm.js',
        'function a() {}',
        'function b() {}',
        'if (x) module.exports = a;',
        'else module.exports = b;',
      ),
      f('u.js', "const m = require('./m');", 'function go() { m(); }'),
    );

    expect(links).toEqual([]);
    expect(parts(unresolved)).toEqual([either]);
  });

  it('are what a later statement sets for good', async () => {
    const { links, unresolved } = await found(
      f('m.js', 'function a() {}', 'function b() {}', 'if (x) exports.f = a;', 'exports.f = b;'),
      f('u.js', "const { f } = require('./m');", 'function go() { f(); }'),
    );

    expect(links).toEqual([go('m.js|function|b')]);
    expect(unresolved).toEqual([]);
  });
});

describe('a variable that is given a module after its declaration', () => {
  const m = f('m.js', 'exports.f = function f() {};', 'exports.sub = { g() {} };');
  const calls = (links: string[]) => links.filter((link) => link.startsWith('CALLS'));

  it.each([
    ['at once', ['let x; x = require("./m");', 'function go() { x.f(); }']],
    ['in a `try`', ['let x;', 'try { x = require("./m"); } catch {}', 'function go() { x.f(); }']],
    ['in a function', ['function go() { let x; x = require("./m"); x.f(); }']],
    ['in its declaration', ['const x = require("./m");', 'function go() { x.f(); }']],
  ])('has its members: %s', async (_, lines) => {
    const { links, unresolved, external } = await found(m, f('u.js', ...lines));

    expect(calls(links)).toEqual([go('m.js|function|f')]);
    expect(unresolved).toEqual([]);
    expect(external).toBe(0);
  });

  it('reports a name that the module does not have', async () => {
    const { links, unresolved, external } = await found(
      m,
      f('u.js', 'let x;', 'x = require("./m");', 'function go() { x.nope(); }'),
    );

    expect(calls(links)).toEqual([]);
    expect(unresolved).toEqual(['unknown-export | u.js|file|u.js @ 2:require("./m")']);
    expect(external).toBe(0);
  });

  it('is external for a package, and not linked when it is given two modules', async () => {
    const lodash = await found(
      f('u.js', 'let x;', "x = require('lodash');", 'function go() { x.f(); }'),
    );
    expect(calls(lodash.links)).toEqual([]);
    expect(lodash.unresolved).toEqual([]);
    expect(lodash.external).toBe(1);

    const two = await found(
      m,
      f('n.js', 'exports.f = function f() {};'),
      f(
        'u.js',
        'let x;',
        'if (y) x = require("./m");',
        'else x = require("./n");',
        'function go() { x.f(); }',
      ),
    );
    expect(calls(two.links)).toEqual([]);
    expect(two.unresolved).toEqual([
      'ambiguous | u.js|function|go @ 4:x.f() | m.js|function|f | n.js|function|f',
    ]);
  });
});

describe('a component in `memo` and `forwardRef`', () => {
  it.each([
    'memo(Page)',
    'memo(forwardRef(Page))',
    'React.memo(React.forwardRef(Page))',
    'memo(forwardRef(memo(Page)))',
  ])('%s is the component', async (wrapped) => {
    const { links, unresolved } = await found(
      f(
        'p.jsx',
        "import React, { memo, forwardRef } from 'react';",
        'function Page() { return <div />; }',
        `export default ${wrapped};`,
      ),
      f('u.jsx', "import P from './p';", 'export function App() { return <P />; }'),
    );

    expect(links).toEqual(['RENDERS u.jsx|component|App -> p.jsx|component|Page']);
    expect(unresolved).toEqual([]);
  });

  it('is not what another call inside gives', async () => {
    const { links, unresolved } = await found(
      f(
        'p.jsx',
        "import { memo } from 'react';",
        "import { connect } from 'lodash';",
        'function Page() { return <div />; }',
        'export default memo(connect(Page));',
      ),
      f('u.jsx', "import P from './p';", 'export function App() { return <P />; }'),
    );

    expect(links).toEqual([]);
    expect(unresolved).toEqual(['no-entity | u.jsx|component|App @ 2:<P />']);
  });
});

describe('a chain that is too long for the compiler', () => {
  const aliases = (count: number) =>
    f(
      'long.js',
      'export const a0 = { go() {} };',
      ...Array.from({ length: count }, (_, i) => `export const a${i + 1} = a${i};`),
      `export function main() { a${count}.go(); }`,
    );
  const choice = (operator: string) => (count: number) =>
    f(
      'long.js',
      'function a() {}',
      `const c = ${Array(count).fill('a').join(` ${operator} `)};`,
      'export function main() { c(); a(); }',
    );
  const others = [
    f('ok.js', 'export function ok() {}'),
    f('u.js', "import { main } from './long';", "import { ok } from './ok';", 'main(); ok();'),
  ];

  it.each([
    ['3,000 aliases', aliases(3000)],
    ['3,000 terms of ||', choice('||')(3000)],
    ['3,000 terms of &&', choice('&&')(3000)],
    ['3,000 terms of ??', choice('??')(3000)],
  ])('leaves out only its own file: %s', async (_, long) => {
    const { links, unresolved, output } = await resolve([long, ...others]);

    expect(links).toEqual(['CALLS u.js|file|u.js -> ok.js|function|ok call @ 3:ok()']);
    expect(unresolved).toEqual(["no-entity | u.js|file|u.js @ 1:import { main } from './long'"]);
    expect(output.limitations.map(({ code, path }) => [code, path])).toEqual([
      ['PARSE_ERROR', 'long.js'],
    ]);
  });

  it.each([
    [
      '300 aliases',
      aliases(300),
      'CALLS long.js|function|main -> long.js|method|a0.go call @ 302:a300.go()',
    ],
    [
      '300 terms of ||',
      choice('||')(300),
      'CALLS long.js|function|main -> long.js|function|a call @ 3:a()',
    ],
  ])('is resolved when it is shorter: %s', async (_, long, expected) => {
    const { links, output } = await resolve([long, ...others]);

    expect(links).toContain(expected);
    expect(links).toContain('CALLS u.js|file|u.js -> long.js|function|main call @ 3:main()');
    expect(output.limitations).toEqual([]);
  });

  it('that runs through several files leaves out the file that uses it', async () => {
    const part = (n: number) =>
      f(
        `p${n}.js`,
        n === 0 ? 'export const a0 = { go() {} };' : `import { a${n * 300} } from './p${n - 1}';`,
        ...Array.from({ length: 300 }, (_, i) => {
          const at = n * 300 + i;
          return `export const a${at + 1} = a${at};`;
        }),
      );
    const { links, output } = await resolve([
      ...Array.from({ length: 10 }, (_, n) => part(n)),
      f('a.js', "import { a3000 } from './p9';", 'export function main() { a3000.go(); }'),
      f('ok.js', 'export function ok() {}'),
      f('u.js', "import { ok } from './ok';", 'ok();'),
    ]);

    expect(links).toContain('CALLS u.js|file|u.js -> ok.js|function|ok call @ 2:ok()');
    expect(links).toContain(
      'REFERENCES p9.js|variable|a3000 -> p9.js|variable|a2999 reference @ 301:a2999',
    );
    expect(output.limitations.map(({ code, path }) => [code, path])).toEqual([
      ['PARSE_ERROR', 'a.js'],
    ]);
  });
});

describe('a property that another file sets', () => {
  const deps = f(
    's.js',
    'export class Smtp { send() {} }',
    'export const deps = { mailer: new Smtp() };',
  );
  const app = f(
    'app.js',
    "import { deps } from './s';",
    'export function go() { deps.mailer.send(); }',
  );
  const mock = (path: string) =>
    f(
      path,
      "import { deps } from './s';",
      'deps.mailer = { send: jest.fn() };',
      'export function check() { deps.mailer.send(); }',
    );
  const calls = (links: string[]) => links.filter((link) => /^CALLS (app|mock)/.test(link));
  const linked = 'CALLS app.js|function|go -> s.js|method|Smtp.send call @ 2:deps.mailer.send()';
  const inApp = 'ambiguous | app.js|function|go @ 2:deps.mailer.send() | s.js|method|Smtp.send';
  const inMock =
    'ambiguous | mock.js|function|check @ 3:deps.mailer.send() | s.js|method|Smtp.send';

  it('is linked when no other file sets it', async () => {
    const { links, unresolved } = await resolve([deps, app]);

    expect(calls(links)).toEqual([linked]);
    expect(unresolved).toEqual([]);
  });

  it('is still linked in the application when a test sets it, but not in the test', async () => {
    const { links, unresolved } = await resolve([deps, app, mock('mock.js')], ['.'], {
      tests: ['mock.js'],
    });

    expect(calls(links)).toEqual([linked]);
    expect(unresolved).toEqual([inMock]);
  });

  it('is ambiguous everywhere when a file that is no test sets it', async () => {
    const { links, unresolved } = await resolve([deps, app, mock('mock.js')]);

    expect(calls(links)).toEqual([]);
    expect(unresolved).toEqual([inApp, inMock]);
  });

  it('is ambiguous in a test when the application sets it', async () => {
    const { unresolved } = await resolve([deps, app, mock('mock.js')], ['.'], {
      tests: ['app.js'],
    });

    expect(unresolved).toEqual([inApp, inMock]);
  });
});

describe('a member as a property of an exported object', () => {
  const slice = (...exported: string[]) =>
    f(
      's.js',
      "import { createSlice } from 'lodash';",
      'const slice = createSlice({});',
      'function list() {}',
      'const api = { list };',
      ...exported,
    );
  const toSlice = 'REFERENCES u.js|function|go -> s.js|variable|slice';

  it.each([
    ['export default { cart: slice.reducer };', "import r from './s';", 'r.cart'],
    ['module.exports = { cart: slice.reducer };', "const r = require('./s');", 'r.cart'],
    ['module.exports = { cart: slice.reducer };', "const { cart } = require('./s');", 'cart'],
  ])('%s stands for what it is read from: %s', async (exported, taken, used) => {
    const { links, unresolved } = await found(
      slice(exported),
      f('u.js', taken, `function go() { return ${used}; }`),
    );

    expect(links).toEqual([toSlice]);
    expect(unresolved).toEqual([]);
  });

  it('is a reference also when it is called', async () => {
    const { links, external } = await found(
      slice('export default { cart: slice.reducer };'),
      f('u.js', "import r from './s';", 'function go() { r.cart(); }'),
    );

    expect(links).toEqual([toSlice]);
    // Only `createSlice`: the call has a target.
    expect(external).toBe(1);
  });

  it('keeps the links of a property that leads to an entity', async () => {
    const { links, unresolved } = await found(
      slice('export default { list: api.list, own() {}, other: list };'),
      f('u.js', "import r from './s';", 'function go() { r.list(); r.own(); r.other(); }'),
    );

    expect(links).toEqual([
      go('s.js|function|list'),
      go('s.js|function|list'),
      go('s.js|method|default.own'),
    ]);
    expect(unresolved).toEqual([]);
  });

  it('keeps the link to an object that has an entity itself', async () => {
    const { links } = await found(
      slice('export const r = { cart: slice.reducer };'),
      f('u.js', "import { r } from './s';", 'function go() { return r.cart; }'),
    );
    const byDefault = await found(
      slice('const r = { cart: slice.reducer };', 'export default r;'),
      f('u.js', "import r from './s';", 'function go() { return r.cart; }'),
    );

    expect(links).toEqual(['REFERENCES u.js|function|go -> s.js|variable|r']);
    expect(byDefault.links).toEqual(links);
  });

  it('still reports the object itself, and a value that is read from nothing', async () => {
    const { links, unresolved } = await found(
      slice('export default { cart: slice.reducer, size: 3 };'),
      f('u.js', "import r from './s';", 'function go() { return [r, r.size]; }'),
    );

    expect(links).toEqual([]);
    expect(unresolved).toEqual([
      'no-entity | u.js|function|go @ 2:r',
      'no-entity | u.js|function|go @ 2:r',
    ]);
  });
});

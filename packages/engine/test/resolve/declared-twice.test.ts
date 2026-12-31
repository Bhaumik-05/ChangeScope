import { describe, expect, it } from 'vitest';
import { file, resolve } from './helpers.ts';

// F04: a function that one file declares twice. Every expected result is worked out by hand.

const f = (path: string, ...lines: string[]) => file(path, `${lines.join('\n')}\n`);

const twice = ['function x() { return 1; }', 'function x() { return 2; }'];

async function found(...files: ReturnType<typeof file>[]) {
  const { links, unresolved, output, entities } = await resolve(files);
  return { links, unresolved, external: output.externalCallCount, entities };
}

describe('a function declared twice in one file', () => {
  it('is ambiguous for a call in that file, with both as candidates', async () => {
    const { links, unresolved, external } = await found(
      f('m.js', ...twice, 'export function user() { return x(); }'),
    );

    expect(links).toEqual([]);
    expect(unresolved).toEqual([
      'ambiguous | m.js|function|user @ 3:x() | m.js|function|x | m.js|function|x#2',
    ]);
    expect(external).toBe(0);
  });

  it.each([
    ['one is exported', ['function x() {}', 'export function x() {}'], 'm.js|function|x'],
    [
      'both are in a function',
      ['function outer() {', '  function x() {}', '  function x() {}', '  x();', '}'],
      'm.js|function|outer.x',
    ],
  ])('is ambiguous when %s', async (_, m, key) => {
    const { links, unresolved } = await found(
      f('m.js', ...m, ...(key.includes('outer') ? [] : ['x();'])),
    );

    expect(links).toEqual([]);
    expect(unresolved.map((u) => u.split(' | ').filter((_part, i) => i !== 1))).toEqual([
      ['ambiguous', key, `${key}#2`],
    ]);
  });

  it('is ambiguous when it is passed as a value or rendered', async () => {
    const { links, unresolved } = await found(
      f(
        'm.jsx',
        'function Row() { return <i />; }',
        'function Row() { return <b />; }',
        'export function Page() { return <Row />; }',
        'export function list(items) { return items.map(Row); }',
      ),
    );

    expect(links).toEqual([]);
    expect(unresolved).toEqual([
      'ambiguous | m.jsx|component|Page @ 3:<Row /> | m.jsx|component|Row | m.jsx|component|Row#2',
      'ambiguous | m.jsx|function|list @ 4:Row | m.jsx|component|Row | m.jsx|component|Row#2',
    ]);
  });

  const importX = "import { x } from './m';";
  it.each([
    ['two exported functions', twice.map((each) => `export ${each}`), importX, 'x()'],
    ['an export list', [...twice, 'export { x };'], importX, 'x()'],
    ['a namespace import', [...twice, 'export { x };'], "import * as m from './m';", 'm.x()'],
    ['a default export', [...twice, 'export default x;'], "import x from './m';", 'x()'],
    [
      '`module.exports = { x }`',
      [...twice, 'module.exports = { x };'],
      "const { x } = require('./m');",
      'x()',
    ],
    [
      'a member of the module',
      [...twice, 'module.exports = { x };'],
      "const m = require('./m');",
      'm.x()',
    ],
    ['`exports.x = x`', [...twice, 'exports.x = x;'], "const { x } = require('./m');", 'x()'],
    ['`module.exports = x`', [...twice, 'module.exports = x;'], "const x = require('./m');", 'x()'],
    ['a direct `require`', [...twice, 'module.exports = x;'], '', "require('./m')()"],
  ])('is ambiguous for a call from another file through %s', async (_, m, taken, call) => {
    const { links, unresolved, external } = await found(
      f('m.js', ...m),
      f('u.js', taken, `function go() { ${call}; }`),
    );

    expect(links).toEqual([]);
    expect(unresolved).toEqual([
      `ambiguous | u.js|function|go @ 2:${call} | m.js|function|x | m.js|function|x#2`,
    ]);
    expect(external).toBe(0);
  });

  it('is ambiguous for the object that holds it and for a call through that object', async () => {
    const { links, unresolved } = await found(
      f('m.js', ...twice, 'export const api = { x };'),
      f('u.js', "import { api } from './m';", 'function go() { api.x(); }'),
    );

    expect(links).toEqual([]);
    // Written in a variable's declaration, `x` is a use by that variable.
    expect(unresolved).toEqual([
      'ambiguous | m.js|variable|api @ 3:x | m.js|function|x | m.js|function|x#2',
      'ambiguous | u.js|function|go @ 2:api.x() | m.js|function|x | m.js|function|x#2',
    ]);
  });

  it.each(["export * from './m';", "export { x } from './m';"])(
    'is reported where it is called, not at the import, through `%s`',
    async (barrel) => {
      const { links, unresolved } = await found(
        f('m.js', ...twice.map((each) => `export ${each}`)),
        f('all.js', barrel),
        f('u.js', "import { x } from './all';", 'function go() { x(); }'),
      );

      expect(links).toEqual([]);
      expect(unresolved).toEqual([
        'ambiguous | u.js|function|go @ 2:x() | m.js|function|x | m.js|function|x#2',
      ]);
    },
  );
});

describe('functions of one name that are not declared twice', () => {
  it('keep their links when each is in a block of its own', async () => {
    const { links, unresolved } = await found(
      f('m.js', 'if (a) { function x() {} x(); }', 'else { function x() {} x(); }'),
    );

    expect(links).toEqual([
      'CALLS m.js|file|m.js -> m.js|function|x call @ 1:x()',
      'CALLS m.js|file|m.js -> m.js|function|x#2 call @ 2:x()',
    ]);
    expect(unresolved).toEqual([]);
  });

  const overloaded = [
    'function x(a: string): void;',
    'function x(a: number): void;',
    'function x(a: any) {}',
  ];
  const importX = "import { x } from './m';";
  it.each([
    ['exported functions', overloaded.map((each) => `export ${each}`), importX],
    ['an export list', [...overloaded, 'export { x };'], importX],
    ['a default export', [...overloaded, 'export default x;'], "import x from './m';"],
    ['ambient functions', overloaded.slice(0, 2).map((e) => `export declare ${e}`), importX],
  ])('keep one entity and one link when they are overloads: %s', async (_, m, taken) => {
    const { links, unresolved, entities } = await found(
      f('m.ts', ...m),
      f('u.ts', taken, 'function go() { x(1); }'),
    );

    expect([...entities.values()].filter((e) => e.name === 'x')).toHaveLength(1);
    expect(links).toEqual(['CALLS u.ts|function|go -> m.ts|function|x call @ 2:x(1)']);
    expect(unresolved).toEqual([]);
  });

  it.each([
    ['in their own file', [f('m.ts', ...overloaded, 'function go() { x(1); }')], 'm.ts', 4],
    [
      'through `export *`',
      [
        f('m.ts', ...overloaded.map((each) => `export ${each}`)),
        f('all.ts', "export * from './m';"),
        f('u.ts', "import { x } from './all';", 'function go() { x(1); }'),
      ],
      'u.ts',
      2,
    ],
  ])('keep one link when they are overloads called %s', async (_, files, from, line) => {
    const { links, unresolved } = await found(...files);

    expect(links).toEqual([`CALLS ${from}|function|go -> m.ts|function|x call @ ${line}:x(1)`]);
    expect(unresolved).toEqual([]);
  });
});

const go = 'function go() { x(); }';
const X = ['m.js|function|x', 'm.js|function|x#2'];
const method = (owner: string) => [`m.js|method|${owner}.x`, `m.js|method|${owner}.x#2`];

/** Only the calls of `x`: other links, such as `new A()`, are not looked at. */
const callsOfX = (links: string[]) => links.filter((link) => / -> \S+[|.]x(#2)? /.test(link));

describe('other forms of a function that is defined twice', () => {
  it.each([
    ['two `var`', ['var x = function () {};', 'var x = () => {};', go], X],
    ['a `function` and a `var`', ['function x() {}', 'var x = function () {};', go], X],
    [
      '`var` in the branches of an `if`',
      ['if (a) { var x = function () {}; }', 'else { var x = function () {}; }', go],
      X,
    ],
    [
      'a function and one in a block of a script',
      ['function x() {}', 'if (a) { function x() {} }', go],
      X,
    ],
    [
      'two `var` in a function',
      ['function go() {', '  var x = function () {};', '  { var x = function () {}; }', '  x(); }'],
      ['m.js|function|go.x', 'm.js|function|go.x#2'],
    ],
    [
      'two clauses of a `switch`',
      [
        'function go(a) { switch (a) {',
        '  case 1: function x() {}',
        '  default: function x() {}',
        '  x(); } }',
      ],
      ['m.js|function|go.x', 'm.js|function|go.x#2'],
    ],
    [
      'methods, by `new`',
      ['class A { x() {} x() {} }', 'function go() { new A().x(); }'],
      method('A'),
    ],
    ['methods, by `this`', ['class A { x() {} x() {}', '  go() { this.x(); } }'], method('A')],
    [
      'methods, by a typed variable',
      ['class A { x() {} x() {} }', 'function go() { const a = new A(); a.x(); }'],
      method('A'),
    ],
    [
      'inherited methods',
      ['class A { x() {} x() {} }', 'class B extends A {}', 'function go() { new B().x(); }'],
      method('A'),
    ],
    [
      'static methods',
      ['class A { static x() {} static x() {} }', 'function go() { A.x(); }'],
      method('A'),
    ],
    [
      'a method and a field',
      ['class A { x() {} x = () => {}; }', 'function go() { new A().x(); }'],
      method('A'),
    ],
    [
      'getters',
      [
        'class A { get x() { return 1; } get x() { return 2; } }',
        'function go() { return new A().x; }',
      ],
      method('A'),
    ],
    [
      'methods of an object',
      ['const o = { x() {}, x() {} };', 'function go() { o.x(); }'],
      method('o'),
    ],
    [
      'properties of an object',
      ['const o = { x: () => {}, "x": function () {} };', 'function go() { o.x(); }'],
      method('o'),
    ],
  ])('is ambiguous for %s', async (_, m, candidates) => {
    const { links, unresolved, external } = await found(f('m.js', ...m));

    expect(callsOfX(links)).toEqual([]);
    expect(unresolved.map((each) => each.split(' | ').toSpliced(1, 1))).toEqual([
      ['ambiguous', ...candidates],
    ]);
    expect(external).toBe(0);
  });

  const functionAndVar = ['function x() {}', 'var x = function () {};'];
  const required = "const { x } = require('./m');";
  it.each([
    ['two `var`', ['var x = () => {};', 'var x = () => {};', 'module.exports = { x };'], required],
    ['`module.exports = { x }`', [...functionAndVar, 'module.exports = { x };'], required],
    ['`export { x }`', [...functionAndVar, 'export { x };'], "import { x } from './m';"],
    ['`export default x`', [...functionAndVar, 'export default x;'], "import x from './m';"],
    ['an exported object with two methods', ['module.exports = { x() {}, x() {} };'], required],
  ])('is ambiguous from another file: %s', async (_, m, taken) => {
    const { links, unresolved } = await found(f('m.js', ...m), f('u.js', taken, go));

    expect(links).toEqual([]);
    expect(unresolved).toEqual([['ambiguous', 'u.js|function|go @ 2:x()', ...X].join(' | ')]);
  });
});

describe('a name that is set again', () => {
  const required = "const { x } = require('./m');";
  const functions = ['function a() {}', 'function b() {}'];
  it.each([
    [
      '`exports.x`, by its last function',
      ['exports.x = () => {};', 'module.exports.x = () => {};'],
      'x#2',
    ],
    ['`exports.x`, by its last name', [...functions, 'exports.x = a;', 'exports.x = b;'], 'b'],
    [
      '`exports.x = void 0` first',
      ['exports.x = void 0;', 'function b() {}', 'exports.x = b;'],
      'b',
    ],
    ['a property, by its last name', [...functions, 'module.exports = { x: a, x: b };'], 'b'],
  ])('links to what it is in the end: %s', async (_, m, target) => {
    const { links, unresolved } = await found(f('m.js', ...m), f('u.js', required, go));

    expect(links).toEqual([`CALLS u.js|function|go -> m.js|function|${target} call @ 2:x()`]);
    expect(unresolved).toEqual([]);
  });

  it('is ambiguous when the last one is set in a block, which may not run', async () => {
    const { links, unresolved } = await found(
      f('m.js', ...functions, 'exports.x = a;', 'if (c) { exports.x = b; }'),
      f('u.js', required, go),
    );

    expect(links).toEqual([]);
    expect(unresolved).toEqual([
      "ambiguous | u.js|file|u.js @ 1:require('./m') | m.js|function|a | m.js|function|b",
    ]);
  });
});

describe('definitions that are not of one name', () => {
  it.each([
    [
      'a `var` without a value',
      ['function x() {}', 'var x;', go],
      ['CALLS m.js|function|go -> m.js|function|x call @ 3:x()'],
    ],
    [
      'a function in a block of a module',
      ['export function x() {}', 'if (a) { function x() {} x(); }', go],
      [
        'CALLS m.js|file|m.js -> m.js|function|x#2 call @ 2:x()',
        'CALLS m.js|function|go -> m.js|function|x call @ 3:x()',
      ],
    ],
    [
      'a function in a block of a strict script',
      ["'use strict';", 'function x() {}', 'if (a) { function x() {} }', go],
      ['CALLS m.js|function|go -> m.js|function|x call @ 4:x()'],
    ],
    [
      'a `var` in another function',
      ['function x() {}', 'function go() { var x = () => {}; x(); }', 'function to() { x(); }'],
      [
        'CALLS m.js|function|go -> m.js|function|go.x call @ 2:x()',
        'CALLS m.js|function|to -> m.js|function|x call @ 3:x()',
      ],
    ],
    [
      'a static method and one of an instance',
      [
        'class A { static x() {} x() {} }',
        'function go() { A.x(); }',
        'function to() { new A().x(); }',
      ],
      [
        'CALLS m.js|function|go -> m.js|method|A.x call @ 2:A.x()',
        'CALLS m.js|function|to -> m.js|method|A.x#2 call @ 3:new A().x()',
      ],
    ],
    [
      'a getter and its setter',
      [
        'class A { get x() { return 1; } set x(v) {} }',
        'function go(v) { const a = new A(); a.x = v; }',
        'function to() { const a = new A(); return a.x; }',
      ],
      [
        'REFERENCES m.js|function|go -> m.js|method|A.x#2 reference @ 2:a.x',
        'REFERENCES m.js|function|to -> m.js|method|A.x reference @ 3:a.x',
      ],
    ],
    [
      'a method that a subclass overrides',
      ['class A { x() {} }', 'class B extends A { x() {} }', 'function go() { new B().x(); }'],
      ['CALLS m.js|function|go -> m.js|method|B.x call @ 3:new B().x()'],
    ],
  ])('keep their links: %s', async (_, m, expected) => {
    const { links, unresolved } = await found(f('m.js', ...m));

    expect(callsOfX(links)).toEqual(expected);
    expect(unresolved).toEqual([]);
  });

  it('keep one link for the overloads of a method', async () => {
    const { links, unresolved } = await found(
      f(
        'm.ts',
        'class A { x(a: string): void; x(a: number): void; x(a: any) {} }',
        'function go() { new A().x(1); }',
      ),
    );

    expect(callsOfX(links)).toEqual([
      'CALLS m.ts|function|go -> m.ts|method|A.x call @ 2:new A().x(1)',
    ]);
    expect(unresolved).toEqual([]);
  });
});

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

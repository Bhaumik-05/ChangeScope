import { describe, expect, it } from 'vitest';
import { file, resolve } from './helpers.ts';

// F04 T1: the program, relative imports, the join by name position and direct calls (AC7).
// Every expected row and range is worked out by hand from the samples.

describe('a shared name is not a link (AC7)', () => {
  it('links only the bound function of two with one name, and not a shadowing parameter', async () => {
    const { rows } = await resolve([
      file('a.ts', 'export function placeOrder() {}\n'),
      file('b.ts', 'export function placeOrder() {}\n'),
      file(
        'c.ts',
        [
          "import { placeOrder } from './a';",
          'export function f() { placeOrder(); }',
          'export function g(placeOrder: () => void) { placeOrder(); }',
          '',
        ].join('\n'),
      ),
    ]);

    expect(rows).toEqual([
      'CALLS c.ts|function|f -> a.ts|function|placeOrder call @ 2:placeOrder()',
      "IMPORTS c.ts|file|c.ts -> a.ts|file|a.ts import @ 1:import { placeOrder } from './a'",
    ]);
  });

  it.each(['js', 'ts'])(
    'makes no edge between two %s files with no import or export',
    async (ext) => {
      const { rows } = await resolve([
        file(`one.${ext}`, 'function helper() {}\n'),
        file(`other/two.${ext}`, 'function run() { helper(); }\n'),
      ]);

      expect(rows).toEqual([]);
    },
  );

  it('makes no edge to an ambient global that nothing imports', async () => {
    const { rows } = await resolve([
      file('globals.d.ts', 'declare function ambient(): void;\n'),
      file('use.ts', 'export function run() { ambient(); }\n'),
    ]);

    expect(rows).toEqual([]);
  });
});

describe('end to end', () => {
  it('links the calls and `new` within one file', async () => {
    const { rows } = await resolve([
      file('a.js', 'class A {}\nfunction make() { return new A(); }\nmake();\n'),
    ]);

    expect(rows).toEqual([
      'CALLS a.js|file|a.js -> a.js|function|make call @ 3:make()',
      'CALLS a.js|function|make -> a.js|class|A new @ 2:new A()',
    ]);
  });

  it('joins by position in a file with a byte order mark and CRLF', async () => {
    const { rows } = await resolve([
      file('h.ts', '\uFEFFexport function helper() {}\r\n'),
      file('u.ts', "\uFEFFimport { helper } from './h';\r\nexport const run = () => helper();\r\n"),
    ]);

    expect(rows).toEqual([
      'CALLS u.ts|function|run -> h.ts|function|helper call @ 2:helper()',
      "IMPORTS u.ts|file|u.ts -> h.ts|file|h.ts import @ 1:import { helper } from './h'",
    ]);
  });

  it.each([
    ['./lib', 'lib.ts'],
    ['./lib.ts', 'lib.ts'],
    ['./lib.js', 'lib.ts'],
    ['./lib', 'lib/index.jsx'],
  ])('follows the relative specifier %s to %s', async (specifier, target) => {
    const { rows } = await resolve([
      file(target, 'export function f() {}\n'),
      file('main.ts', `import { f } from '${specifier}';\nf();\n`),
    ]);

    expect(rows.map((row) => row.split(/ (call|import) @ /)[0])).toEqual([
      `CALLS main.ts|file|main.ts -> ${target}|function|f`,
      `IMPORTS main.ts|file|main.ts -> ${target}|file|${target.split('/').pop()}`,
    ]);
  });
});

import { describe, expect, it } from 'vitest';
import { type ParseFile, parseSources } from '../../src/index.ts';
import { resolveScripts } from '../../src/resolve/resolve-scripts.ts';

// F04 T1: the program, relative imports, the join by name position and direct calls (AC7).
// Every expected row and range is worked out by hand from the samples.

const commitSha = 'a'.repeat(40);

function file(path: string, text: string): ParseFile {
  return {
    path,
    package: '.',
    layer: 'unclassified',
    fileType: path.split('.').pop() ?? '',
    text,
  };
}

/** Parses and resolves, and writes each dependency as `type source -> target rule @ range`. */
async function resolve(files: ParseFile[]) {
  const packages = [{ folder: '.', layer: 'unclassified' as const }];
  const parsed = await parseSources({ commitSha, packages, files });
  const output = resolveScripts({
    commitSha,
    files: [],
    parsable: files,
    packages,
    configs: [],
    parsed,
  });
  const keys = new Map(parsed.entities.map((e) => [e.id, e.key.slice('.|'.length)]));
  const rows = output.dependencies.map((d) => {
    const ranges = d.evidence.map(
      (r) => `${r.startLine}:${r.startColumn}-${r.endLine}:${r.endColumn}`,
    );
    const link = `${keys.get(d.sourceId)} -> ${keys.get(d.targetId)}`;
    return `${d.type} ${link} ${d.status} ${d.rule} @ ${ranges.join(',')}`;
  });
  return { rows: rows.sort(), output };
}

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
      'CALLS c.ts|function|f -> a.ts|function|placeOrder resolved call @ 2:23-2:35',
      'IMPORTS c.ts|file|c.ts -> a.ts|file|a.ts resolved import @ 1:1-1:33',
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
      'CALLS a.js|file|a.js -> a.js|function|make resolved call @ 3:1-3:7',
      'CALLS a.js|function|make -> a.js|class|A resolved new @ 2:26-2:33',
    ]);
  });

  it('joins by position in a file with a byte order mark and CRLF', async () => {
    const { rows } = await resolve([
      file('h.ts', '\uFEFFexport function helper() {}\r\n'),
      file('u.ts', "\uFEFFimport { helper } from './h';\r\nexport const run = () => helper();\r\n"),
    ]);

    expect(rows).toEqual([
      'CALLS u.ts|function|run -> h.ts|function|helper resolved call @ 2:26-2:34',
      'IMPORTS u.ts|file|u.ts -> h.ts|file|h.ts resolved import @ 1:1-1:29',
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

    expect(rows.map((row) => row.split(' resolved ')[0])).toEqual([
      `CALLS main.ts|file|main.ts -> ${target}|function|f`,
      `IMPORTS main.ts|file|main.ts -> ${target}|file|${target.split('/').pop()}`,
    ]);
  });
});

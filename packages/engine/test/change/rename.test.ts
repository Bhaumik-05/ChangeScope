import { describe, expect, it } from 'vitest';
import type { Comparison } from '../../src/index.ts';
import { compareFiles, lines } from './helpers.ts';

// F06 T5: AC2, AC23 and renames that change the grammar. Every expected list is worked out by hand
// from "Renamed files" of the spec and "Choices" of the plan.

/** Every reported entity: the kind of change, the key and the detail kinds. */
const reported = ({ changes }: Comparison) =>
  changes.changedEntities.map((e) => `${e.changeKind} ${e.key}: ${e.detailKinds.join(' ')}`);

/** Compares one file that Git must see as renamed, with nothing that could not be analyzed. */
async function renamed(from: string, base: string, to: string, head: string) {
  const result = await compareFiles({ [from]: base }, { [from]: null, [to]: head });
  expect(result.diff.files).toMatchObject([{ status: 'renamed', oldPath: from, path: to }]);
  for (const side of [result.base, result.head]) expect(side.index.diagnostics).toEqual([]);
  expect(result.changes.limitations).toEqual([]);
  return result;
}

const add = ['export function add(a, b) {', '  return a + b;', '}'];
const cart = [
  'class Cart {',
  '  total(items, rate = 1) {',
  '    return items.length * rate;',
  '  }',
  '}',
];

describe('a renamed file (AC2)', { timeout: 60_000 }, () => {
  it('is reported with exactly `renamed`, beside the function that was edited', async () => {
    const result = await renamed(
      'src/old.js',
      lines(...add, ...cart, 'function edited(x) {', '  return x;', '}'),
      'lib/new.js',
      lines(...add, ...cart, 'function edited(x) {', '  return x + 1;', '}'),
    );

    const { effectiveBaseSha, headSha } = result.revisions;
    expect(result.changes.changedEntities).toMatchObject([
      {
        key: '.|lib/new.js|file|new.js',
        changeKind: 'modified',
        detailKinds: ['renamed'],
        baseId: `${effectiveBaseSha}:.|src/old.js|file|old.js`,
        headId: `${headSha}:.|lib/new.js|file|new.js`,
      },
      {
        key: '.|lib/new.js|function|edited',
        changeKind: 'modified',
        detailKinds: ['body'],
        baseId: `${effectiveBaseSha}:.|src/old.js|function|edited`,
        headId: `${headSha}:.|lib/new.js|function|edited`,
      },
    ]);
    expect(result.changes.changedEntities).toHaveLength(2);
  });

  it('has exactly `renamed` when it also gains an exported function', async () => {
    const result = await renamed(
      'old.js',
      lines(...add, ...cart),
      'new.js',
      lines(...add, ...cart, 'export function more() {}'),
    );

    expect(reported(result)).toEqual([
      'modified .|new.js|file|new.js: renamed',
      'added .|new.js|function|more: ',
    ]);
  });

  it('has exactly `renamed` when one of its functions gains a `require`', async () => {
    const result = await renamed(
      'old.js',
      lines(...add, ...cart, 'function load() {}'),
      'new.js',
      lines(...add, ...cart, "function load() { require('fs'); }"),
    );

    expect(reported(result)).toEqual([
      'modified .|new.js|file|new.js: renamed',
      'modified .|new.js|function|load: body',
    ]);
  });
});

describe('an import of the old path (AC23)', { timeout: 60_000 }, () => {
  it('is an unresolved reference of the head index, which F06 does not repeat', async () => {
    const main = "import { add } from './old.js';\nadd(1, 2);\n";
    const result = await compareFiles(
      { 'old.js': lines(...add), 'main.js': main },
      { 'old.js': null, 'new.js': lines(...add) },
    );

    expect(reported(result)).toEqual(['modified .|new.js|file|new.js: renamed']);
    expect(result.changes.limitations).toEqual([]);
    expect(result.base.index.unresolvedReferences).toEqual([]);
    expect(result.head.index.unresolvedReferences).toContainEqual(
      expect.objectContaining({
        sourceId: `${result.revisions.headSha}:.|main.js|file|main.js`,
        reason: 'module-not-found',
      }),
    );
  });
});

describe('a rename that changes the grammar', { timeout: 60_000 }, () => {
  it('gives an unedited `.js` file renamed to `.ts` exactly `renamed`', async () => {
    const text = lines(
      "import { read } from 'fs';",
      ...add,
      ...cart,
      'const twice = (x) => x * 2;',
      'const { one, two = 2 } = read((y) => y);',
      'read(function (z) { return z; });',
      'export default class extends Cart { get(id) { return id; } }',
    );

    expect(reported(await renamed('a.js', text, 'a.ts', text))).toEqual([
      'modified .|a.ts|file|a.ts: renamed',
    ]);
  });

  it('gives an unedited `.js` file with JSX renamed to `.tsx` exactly `renamed`', async () => {
    const text = lines(
      ...add,
      'export function Title({ text }) {',
      '  return <h1 className="t">{text}</h1>;',
      '}',
    );

    expect(reported(await renamed('a.js', text, 'a.tsx', text))).toEqual([
      'modified .|a.tsx|file|a.tsx: renamed',
    ]);
  });

  it('still tells what was edited, and in which part', async () => {
    const result = await renamed(
      'a.js',
      lines(...add, ...cart, 'function edited(x) { return x; }', 'function typed(x) {}', 'add(1);'),
      'a.ts',
      lines(
        ...add,
        ...cart,
        'function edited(x) { return x + 1; }',
        'function typed(x: number) {}',
        'add(2);',
      ),
    );

    expect(reported(result)).toEqual([
      'modified .|a.ts|file|a.ts: body renamed',
      'modified .|a.ts|function|edited: body',
      'modified .|a.ts|function|typed: signature',
    ]);
  });

  it('pairs functions that share a name by what they hold', async () => {
    const second = 'function f(b) { return b * 2; }';
    const result = await renamed(
      'a.js',
      lines(...add, ...cart, 'function f(a) { return a; }', second),
      'a.ts',
      lines(...add, ...cart, second),
    );

    expect(reported(result)).toEqual([
      'deleted .|a.js|function|f: ',
      'modified .|a.ts|file|a.ts: renamed',
    ]);
  });

  it('uses the grammar of base when that of head does not read both', async () => {
    const result = await renamed(
      'a.ts',
      lines(...add, ...cart, 'const id = <string>add(1, 2);'),
      'a.js',
      lines(...add, ...cart, 'const id = add(1, 2);'),
    );

    expect(reported(result)).toEqual([
      'modified .|a.js|file|a.js: renamed',
      'modified .|a.js|variable|id: declaration',
    ]);
  });

  it('uses that of TSX when neither reads both', async () => {
    const result = await renamed(
      'a.js',
      lines(...add, ...cart, 'const id = add(1, 2);', 'const view = <p />;'),
      'a.ts',
      lines(...add, ...cart, 'const id = add(1, 2) as string;', 'const view = null;'),
    );

    expect(reported(result)).toEqual([
      'modified .|a.ts|file|a.ts: renamed',
      'modified .|a.ts|variable|id: declaration',
      'modified .|a.ts|variable|view: declaration',
    ]);
  });

  it('uses the hashes of the index when no grammar reads both', async () => {
    const plain = 'function plain() { return 1; }';
    const result = await renamed(
      'a.js',
      lines(...add, plain, 'const id = add(1, 2);', 'const view = <p />;'),
      'a.ts',
      lines(...add, plain, 'const id = <string>add(1, 2);', 'const view = null;'),
    );

    // `add` was not edited, but the two grammars write its parameters differently (see the plan).
    expect(reported(result)).toEqual([
      'modified .|a.ts|file|a.ts: renamed',
      'modified .|a.ts|function|add: declaration',
      'modified .|a.ts|variable|id: declaration',
      'modified .|a.ts|variable|view: declaration',
    ]);
  });
});

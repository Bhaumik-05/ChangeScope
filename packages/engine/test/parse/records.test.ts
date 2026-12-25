import { describe, expect, it } from 'vitest';
import { enclosingEntity, parseSources } from '../../src/index.ts';

async function parse(path: string, lines: string[]) {
  const result = await parseSources({
    commitSha: 'a'.repeat(40),
    packages: [],
    files: [
      {
        path,
        package: '.',
        layer: 'unclassified',
        fileType: path.split('.').pop() ?? '',
        text: `${lines.join('\n')}\n`,
      },
    ],
  });
  expect(result.limitations).toEqual([]);
  const [file] = result.files;
  if (!file) throw new Error('The file was not parsed.');
  return { entities: result.entities, file };
}

/** The range of the first place where `text` is written on a line, counting from 1. */
function on(lines: string[], line: number, text: string) {
  const column = (lines[line - 1]?.indexOf(text) ?? -1) + 1;
  return { startLine: line, startColumn: column, endLine: line, endColumn: column + text.length };
}

const named = (imported: string, local = imported) => ({ imported, local });

describe('import records (AC13)', () => {
  it('records each ES import and re-export', async () => {
    const lines = [
      "import './side.ts';",
      "import def from './a.ts';",
      "import { b, c as d } from './b.ts';",
      "import * as ns from './c.ts';",
      "import def2, { e } from './d.ts';",
      "import type { T } from './t.ts';",
      "import eq = require('./eq.ts');",
      "export { f, g as h } from './f.ts';",
      "export * from './g.ts';",
      "export * as i from './h.ts';",
    ];
    const { entities, file } = await parse('a.ts', lines);

    const rows: [string, object[], boolean?][] = [
      ['./side.ts', []],
      ['./a.ts', [named('default', 'def')]],
      ['./b.ts', [named('b'), named('c', 'd')]],
      ['./c.ts', [named('*', 'ns')]],
      ['./d.ts', [named('default', 'def2'), named('e')]],
      ['./t.ts', [named('T')]],
      ['./eq.ts', [named('*', 'eq')]],
      ['./f.ts', [named('f'), named('g', 'h')], true],
      ['./g.ts', [named('*')], true],
      ['./h.ts', [named('*', 'i')], true],
    ];
    expect(file.imports).toEqual(
      rows.map(([specifier, names, reexport], i) => ({
        specifier,
        names,
        ...(reexport && { reexport }),
        range: on(lines, i + 1, lines[i]?.slice(0, -1) ?? ''),
      })),
    );
    expect(entities.map((e) => e.kind)).toEqual(['file']);
  });

  it('records require and import() with what they bind', async () => {
    const lines = [
      "const fs = require('node:fs');",
      "const { join, resolve: to } = require('node:path');",
      "const x = require('./x').y;",
      "const lazy = await import('./lazy.js');",
      "require('./side');",
      'const t = require(`./t`);',
      "function f() { return import('./inner.js').then(use); }",
    ];
    const { entities, file } = await parse('a.js', lines);

    const rows: [string, object[], string][] = [
      ['node:fs', [named('*', 'fs')], "require('node:fs')"],
      ['node:path', [named('join'), named('resolve', 'to')], "require('node:path')"],
      ['./x', [named('y', 'x')], "require('./x')"],
      ['./lazy.js', [named('*', 'lazy')], "import('./lazy.js')"],
      ['./side', [], "require('./side')"],
      ['./t', [named('*', 't')], 'require(`./t`)'],
      ['./inner.js', [], "import('./inner.js')"],
    ];
    expect(file.imports).toEqual(
      rows.map(([specifier, names, text], i) => ({
        specifier,
        names,
        range: on(lines, i + 1, text),
      })),
    );
    expect(entities.map((e) => e.name)).toEqual(['a.js', 'f']);
  });

  it('gives no specifier when it is not written as a string', async () => {
    const lines = [
      'const a = require(name);',
      "import('./pages/' + page);",
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the sample is source code.
      'require(`./x/${y}`);',
      "require.resolve('not-a-require');",
    ];
    const { file } = await parse('a.js', lines);

    expect(file.imports).toEqual([
      { names: [named('*', 'a')], range: on(lines, 1, 'require(name)') },
      { names: [], range: on(lines, 2, "import('./pages/' + page)") },
      // biome-ignore lint/suspicious/noTemplateCurlyInString: the sample is source code.
      { names: [], range: on(lines, 3, 'require(`./x/${y}`)') },
    ]);
  });
});

describe('export records (AC13)', () => {
  const records = async (path: string, ...lines: string[]) =>
    (await parse(path, lines)).file.exports.map((e) => [e.local, e.exported, e.range.startLine]);

  it('records each ES export form', async () => {
    expect(
      await records(
        'a.ts',
        'export function f() {}',
        'export const a = 1, { b, c: d } = o;',
        'export default function g() {}',
        'export { h, i as j };',
        'export interface I {}',
        'export declare const k: number;',
        'export namespace N { export const inside = 1; }',
      ),
    ).toEqual([
      ['f', 'f', 1],
      ['a', 'a', 2],
      ['b', 'b', 2],
      ['d', 'd', 2],
      ['g', 'default', 3],
      ['h', 'h', 4],
      ['i', 'j', 4],
      ['I', 'I', 5],
      ['k', 'k', 6],
      ['N', 'N', 7],
    ]);
  });

  it.each([
    ['export default x;', [['x', 'default', 1]]],
    ['export default () => 1;', [['default', 'default', 1]]],
    ['export default { a() {} };', [['default', 'default', 1]]],
    ['export = x;', [['x', '=', 1]]],
    ['module.exports = x;', [['x', '=', 1]]],
    ['module.exports = function () {};', [['default', '=', 1]]],
    [
      'module.exports = { a, b: c, d() {}, e: () => 1 };',
      [
        ['a', 'a', 1],
        ['c', 'b', 1],
        ['d', 'd', 1],
        ['e', 'e', 1],
      ],
    ],
    ['module.exports.x = y;', [['y', 'x', 1]]],
    ['exports.x = () => 1;', [['x', 'x', 1]]],
    ['exports.n = 5;', [[undefined, 'n', 1]]],
  ])('records %s', async (source, expected) => {
    expect(await records('a.ts', source)).toEqual(expected);
  });

  it('gives the range of the whole statement', async () => {
    const lines = ['export const a = 1;', 'module.exports.b = a;'];
    const { file } = await parse('a.js', lines);

    expect(file.exports.map((e) => e.range)).toEqual([
      on(lines, 1, 'export const a = 1'),
      on(lines, 2, 'module.exports.b = a'),
    ]);
  });
});

describe('name positions', () => {
  it('gives where the name of each declaration is written', async () => {
    const lines = [
      'export function f() {}',
      'const { a, b: other } = o;',
      'class K { run() {} }',
      'exports.made = () => 1;',
      'export default () => 2;',
      'function f() {}',
    ];
    const { entities, file } = await parse('a.js', lines);
    const byId = new Map(file.names.map((n) => [n.entityId, n.range]));

    expect(
      Object.fromEntries(
        entities.filter((e) => e.kind !== 'file').map((e) => [e.key.slice(2), byId.get(e.id)]),
      ),
    ).toEqual({
      'a.js|function|f': { startLine: 1, startColumn: 17, endLine: 1, endColumn: 18 },
      'a.js|variable|a': on(lines, 2, 'a'),
      'a.js|variable|other': on(lines, 2, 'other'),
      'a.js|class|K': on(lines, 3, 'K'),
      'a.js|method|K.run': on(lines, 3, 'run'),
      'a.js|function|made': on(lines, 4, 'made'),
      // Nothing names it, so its position is where it starts.
      'a.js|function|default': on(lines, 5, 'export'),
      'a.js|function|f#2': { startLine: 6, startColumn: 10, endLine: 6, endColumn: 11 },
    });
  });
});

describe('enclosing entity (AC14)', () => {
  const lines = [
    "import x from './x.ts';",
    'function outer() {',
    '  items.map((i) => {',
    '    use(i);',
    '  });',
    '  const inner = () => { go(); };',
    '}',
    'class K {',
    '  field = 1;',
    '  run() { this.go(); }',
    '}',
    'const value = load();',
    'export function useThing() { fetch(); }',
  ];

  it.each([
    ['inside an anonymous callback in a function', 4, 'use', 'outer'],
    ['inside a nested function', 6, 'go', 'outer.inner'],
    ['inside a method', 10, 'this', 'K.run'],
    ['in a class outside its methods', 9, 'field', 'a.ts'],
    ['in a module-level value', 12, 'load', 'a.ts'],
    ['on an import', 1, 'x', 'a.ts'],
    ['inside a hook', 13, 'fetch', 'useThing'],
    ['on the last brace of a function', 7, '}', 'outer'],
  ])('is the named callable or the file: %s', async (_name, line, text, expected) => {
    const { entities } = await parse('a.ts', lines);
    const { startColumn } = on(lines, line, text);

    expect(enclosingEntity(entities, 'a.ts', { line, column: startColumn })?.qualifiedName).toBe(
      expected,
    );
  });

  it('ends after the last character', async () => {
    const { entities } = await parse('a.ts', lines);

    expect(enclosingEntity(entities, 'a.ts', { line: 7, column: 2 })?.qualifiedName).toBe('a.ts');
    expect(enclosingEntity(entities, 'b.ts', { line: 1, column: 1 })).toBeUndefined();
  });
});

import { EntitySchema, type Range } from '@cs/contracts';
import { describe, expect, it } from 'vitest';
import { type ParseFile, parseSources } from '../../src/index.ts';

const commitSha = 'a'.repeat(40);

function file(path: string, lines: string[]): ParseFile {
  return {
    path,
    package: '.',
    layer: 'unclassified',
    fileType: path.split('.').pop() ?? '',
    text: `${lines.join('\n')}\n`,
  };
}

async function parse(...files: ParseFile[]) {
  const result = await parseSources({ commitSha, packages: [], files });
  for (const entity of result.entities) EntitySchema.parse(entity);
  return result;
}

/** The declarations of one file in source order, without the file entity. */
async function declared(path: string, ...lines: string[]) {
  const { entities } = await parse(file(path, lines));
  return entities
    .filter((e) => e.kind !== 'file')
    .sort(
      (a, b) =>
        a.range.startLine - b.range.startLine ||
        a.range.startColumn - b.range.startColumn ||
        (a.key < b.key ? -1 : 1),
    );
}

const names = async (path: string, ...lines: string[]) =>
  (await declared(path, ...lines)).map((e) => `${e.kind} ${e.qualifiedName}`);

const exported = async (path: string, ...lines: string[]) =>
  Object.fromEntries((await declared(path, ...lines)).map((e) => [e.qualifiedName, e.exported]));

describe('syntax errors (AC2)', () => {
  it('leaves out only the declaration that has the error', async () => {
    const { entities, limitations } = await parse(
      file('bad.ts', [
        'export function a() {}',
        'function b() { const x = ; }',
        'export function c() {}',
      ]),
      file('good.ts', ['export function d() {}']),
    );

    expect(entities.map((e) => `${e.path} ${e.kind} ${e.name}`)).toEqual([
      'bad.ts file bad.ts',
      'bad.ts function a',
      'bad.ts function c',
      'good.ts file good.ts',
      'good.ts function d',
    ]);
    expect(limitations).toEqual([
      {
        code: 'PARSE_ERROR',
        message: expect.any(String),
        path: 'bad.ts',
        range: { startLine: 2, startColumn: 24, endLine: 2, endColumn: 25 },
      },
    ]);
  });

  it('keeps the intact methods of a class that has a broken one', async () => {
    expect(
      await names('a.ts', 'class K {', '  ok() {}', '  bad() { if ( }', '  fine() {}', '}'),
    ).toEqual(['method K.ok', 'method K.fine']);
  });

  it('keeps only the file when every declaration is broken', async () => {
    expect(await names('a.ts', 'function b() { const x = ; }')).toEqual([]);
  });

  it('finds the intact functions after an unclosed brace', async () => {
    expect(await names('a.ts', 'function b() { if (x) { return 1; }', 'function c() {}')).toEqual([
      'function c',
    ]);
  });
});

describe('names (AC6)', () => {
  it('names functions, classes, methods and nested declarations', async () => {
    expect(
      await names(
        'a.ts',
        'function outer() {',
        '  const local = 1;',
        '  function inner() {}',
        '  items.map(() => { const deep = () => 1; });',
        '}',
        'const arrow = () => 1;',
        'const Named = class Other { m() {} };',
        'class K {',
        '  constructor() {}',
        '  get size() { return 1; }',
        '  static make = () => new K();',
        '  count = 0;',
        "  'quoted name'() {}",
        '  #secret() {}',
        '  [computed]() {}',
        '  run() { function step() {} }',
        '}',
        'const api = { get() {}, post: async () => 1, [key]() {}, nested: { no() {} }, n: 1 };',
        'items.forEach(function each() {});',
      ),
    ).toEqual([
      'function outer',
      'function outer.inner',
      'function outer.deep',
      'function arrow',
      'class Named',
      'method Named.m',
      'class K',
      'method K.constructor',
      'method K.size',
      'method K.make',
      'method K.quoted name',
      'method K.#secret',
      'method K.run',
      'function K.run.step',
      'variable api',
      'method api.get',
      'method api.post',
      'method api.nested.no',
    ]);
  });

  it('names types and module-level variables', async () => {
    expect(
      await names(
        'a.ts',
        'interface I { m(): void }',
        'type T = string;',
        'enum E { A }',
        'let empty;',
        'const [first, , ...rest] = list;',
        'const { a, b: renamed, c = 1, d: { e }, ...others } = source;',
        "const fs = require('node:fs');",
        "const { join } = require('node:path');",
        "const lazy = await import('./x.ts');",
        "const member = require('x').y;",
        'if (flag) { const local = 1; }',
      ),
    ).toEqual([
      'interface I',
      'type T',
      'type E',
      'variable empty',
      'variable first',
      'variable rest',
      'variable a',
      'variable c',
      'variable e',
      'variable others',
      'variable renamed',
    ]);
  });

  it('names declarations inside a namespace', async () => {
    expect(
      await names(
        'a.ts',
        'namespace N.M {',
        '  export const q = 1;',
        '  export function f() {}',
        '}',
        "declare module 'x' { function z(): void }",
        'declare global { interface Window {} }',
      ),
    ).toEqual(['variable N.M.q', 'function N.M.f', 'function z', 'interface Window']);
  });

  it('names the functions of exported objects and CommonJS assignments', async () => {
    expect(await names('a.js', 'export default { a() {}, b: () => 1, c: 2 };')).toEqual([
      'method default.a',
      'method default.b',
    ]);
    expect(await names('b.js', 'module.exports = { a() {}, b: function () {}, c: 2 };')).toEqual([
      'function a',
      'function b',
    ]);
    expect(
      await names('c.js', 'module.exports.x = () => 1;', 'exports.y = function () {};'),
    ).toEqual(['function x', 'function y']);
    expect(await names('d.js', 'exports.n = 1;', 'other.exports = () => 1;')).toEqual([]);
  });

  it.each([
    ['export default function () {}', 'function default'],
    ['export default () => 1;', 'function default'],
    ['export default class { }', 'class default'],
    ['module.exports = function () {};', 'function default'],
    ['module.exports = () => 1;', 'function default'],
    ['module.exports = class {};', 'class default'],
    ['export default function named() {}', 'function named'],
  ])('names %s', async (source, expected) => {
    expect(await names('a.js', source)).toEqual([expected]);
  });

  it('makes one entity of overloads and their implementation', async () => {
    const entities = await declared(
      'a.ts',
      'function f(a: string): void;',
      'function f(a: number): void;',
      'function f(a: any) {}',
      'class K {',
      '  m(a: string): void;',
      '  m(a: any) {}',
      '}',
      'declare function g(a: string): void;',
      'declare function g(a: number): void;',
      'abstract class Q { abstract n(): void; }',
    );

    expect(entities.map((e) => [e.qualifiedName, e.range.startLine])).toEqual([
      ['f', 3],
      ['K', 4],
      ['K.m', 6],
      ['g', 8],
      ['Q', 10],
      ['Q.n', 10],
    ]);
  });

  it('numbers two declarations with one key in source order', async () => {
    const entities = await declared(
      'a.ts',
      'function f() {}',
      'function f() {}',
      'class K { get v() { return 1; } set v(x) {} }',
    );

    expect(entities.map((e) => e.key)).toEqual([
      '.|a.ts|function|f',
      '.|a.ts|function|f#2',
      '.|a.ts|class|K',
      '.|a.ts|method|K.v',
      '.|a.ts|method|K.v#2',
    ]);
    expect(entities.map((e) => e.id)).toEqual(entities.map((e) => `${commitSha}:${e.key}`));
    expect(entities[1]?.qualifiedName).toBe('f');
  });
});

describe('exported (AC7)', () => {
  it('follows export statements and lists', async () => {
    expect(
      await exported(
        'a.ts',
        'export function a() {}',
        'export default function b() {}',
        'function c() {}',
        'const d = 1;',
        'function e() {}',
        'export { c, d as other };',
        "export { e } from './elsewhere.ts';",
        'export class K { m() {} }',
        'export function outer() { function inner() {} }',
        'export interface I {}',
        'export type T = string;',
        'export enum E { A }',
        'export const x = 1, y = () => 2;',
      ),
    ).toEqual({
      a: true,
      b: true,
      c: true,
      d: true,
      e: false,
      K: true,
      'K.m': false,
      outer: true,
      'outer.inner': false,
      I: true,
      T: true,
      E: true,
      x: true,
      y: true,
    });
  });

  it('follows CommonJS exports', async () => {
    expect(
      await exported(
        'a.js',
        'function f() {}',
        'const g = 1;',
        'function h() {}',
        'function hidden() {}',
        'module.exports = { f, other: g, add() {} };',
        'module.exports.x = () => 1;',
        'exports.y = function () {};',
        'exports.z = h;',
      ),
    ).toEqual({ f: true, g: true, h: true, hidden: false, add: true, x: true, y: true });
  });

  it.each(['export default k;', 'module.exports = k;', 'export = k;'])(
    'follows %s',
    async (form) => {
      expect(await exported('a.ts', 'const k = 1;', form)).toEqual({ k: true });
    },
  );

  it('does not export the methods of a default object', async () => {
    expect(await exported('a.js', 'export default { a() {} };')).toEqual({ 'default.a': false });
  });
});

describe('ranges (AC17)', () => {
  const range = (startLine: number, startColumn: number, endLine: number, endColumn: number) =>
    ({ startLine, startColumn, endLine, endColumn }) satisfies Range;

  it('starts at decorators, export or the keyword and ends after the last token', async () => {
    const { entities } = await parse(
      file('a.ts', [
        '@Dec()',
        'export class A {',
        '  @log',
        '  run(): void {}',
        '}',
        'export const x = 1, y = 2;',
        'export function o(a: string): void;',
        'export function o(a: any) {}',
        'const z = 3; // note',
        'declare const w: number;',
      ]),
      file('b.html', ['<p></p>']),
    );

    expect(Object.fromEntries(entities.map((e) => [e.name, e.range]))).toEqual({
      'a.ts': range(1, 1, 11, 1),
      A: range(1, 1, 5, 2),
      run: range(3, 3, 4, 17),
      x: range(6, 14, 6, 19),
      y: range(6, 21, 6, 26),
      o: range(8, 1, 8, 29),
      z: range(9, 1, 9, 12),
      w: range(10, 1, 10, 24),
      'b.html': range(1, 1, 2, 1),
    });
  });
});

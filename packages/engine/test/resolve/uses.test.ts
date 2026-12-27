import { describe, expect, it } from 'vitest';
import { file, resolve } from './helpers.ts';

// F04 T2: the source of each link, references and types, and what is no use (AC9, AC10, AC11).
// Every expected link is worked out by hand from the sample.

const lines = (...text: string[]) => `${text.join('\n')}\n`;

describe('types and inheritance (AC9)', () => {
  const types = file(
    'types.ts',
    lines(
      'export interface Item { sku: string }',
      'export class Base {}',
      'export interface Shape { area(): number }',
      'export type Id = string;',
      'export enum Color { Red }',
    ),
  );

  it('references from the class, interface, type or callable that writes them', async () => {
    const { links } = await resolve([
      types,
      file(
        'm.ts',
        lines(
          "import { Base, type Color, type Id, type Item, type Shape } from './types';",
          'export class Box extends Base implements Shape {',
          '  area() { return 1; }',
          '}',
          'export interface Sized extends Shape { items: Item[] }',
          'export type Pair = [Item, Id];',
          'export function total(items: Item[]): Id {',
          "  const first: Color = 0; return '';",
          '}',
        ),
      ),
    ]);

    expect(links).toEqual([
      'REFERENCES m.ts|class|Box -> types.ts|class|Base extends @ 2:Base',
      'REFERENCES m.ts|class|Box -> types.ts|interface|Shape implements @ 2:Shape',
      'REFERENCES m.ts|function|total -> types.ts|interface|Item reference @ 7:Item',
      'REFERENCES m.ts|function|total -> types.ts|type|Color reference @ 8:Color',
      'REFERENCES m.ts|function|total -> types.ts|type|Id reference @ 7:Id',
      'REFERENCES m.ts|interface|Sized -> types.ts|interface|Item reference @ 5:Item',
      'REFERENCES m.ts|interface|Sized -> types.ts|interface|Shape extends @ 5:Shape',
      'REFERENCES m.ts|type|Pair -> types.ts|interface|Item reference @ 6:Item',
      'REFERENCES m.ts|type|Pair -> types.ts|type|Id reference @ 6:Id',
    ]);
  });

  it('tells a type from a value of the same name', async () => {
    const { links } = await resolve([
      file('r.ts', lines('export const Role = {} as const;', 'export type Role = string;')),
      file('u.ts', lines("import { Role } from './r';", 'export function f(x: Role) { Role; }')),
    ]);

    expect(links).toEqual([
      'REFERENCES u.ts|function|f -> r.ts|type|Role reference @ 2:Role',
      'REFERENCES u.ts|function|f -> r.ts|variable|Role reference @ 2:Role',
    ]);
  });
});

describe('the source of a link (AC10)', () => {
  it('is the callable, the declaration or the file', async () => {
    const { links } = await resolve([
      file(
        'dep.tsx',
        lines(
          'export const limit = 1;',
          'export function helper() {}',
          'export function Icon() { return <i />; }',
        ),
      ),
      file(
        'use.tsx',
        lines(
          "import { helper, Icon, limit } from './dep';",
          '[1].forEach(() => { helper(); });',
          'export function outer() { function inner() { return limit; } return inner; }',
          'export const plain = [limit];',
          'export const { a, b } = { a: limit, b: 2 };',
          'export class K { field = limit; call = helper(); }',
          'export const routes = [{ element: <Icon /> }];',
          'console.log(limit);',
          'export function run() { [1].map(() => limit); }',
        ),
      ),
    ]);

    const dep = 'dep.tsx|variable|limit';
    expect(links).toEqual(
      [
        'CALLS use.tsx|file|use.tsx -> dep.tsx|function|helper call @ 2:helper()',
        'CALLS use.tsx|file|use.tsx -> dep.tsx|function|helper call @ 6:helper()',
        `REFERENCES use.tsx|class|K -> ${dep} reference @ 6:limit`,
        `REFERENCES use.tsx|file|use.tsx -> ${dep} reference @ 8:limit`,
        `REFERENCES use.tsx|function|outer.inner -> ${dep} reference @ 3:limit`,
        'REFERENCES use.tsx|function|outer -> use.tsx|function|outer.inner reference @ 3:inner',
        `REFERENCES use.tsx|function|run -> ${dep} reference @ 9:limit`,
        `REFERENCES use.tsx|variable|a -> ${dep} reference @ 5:limit`,
        `REFERENCES use.tsx|variable|b -> ${dep} reference @ 5:limit`,
        `REFERENCES use.tsx|variable|plain -> ${dep} reference @ 4:limit`,
        'REFERENCES use.tsx|variable|routes -> dep.tsx|component|Icon jsx @ 7:<Icon />',
      ].sort(),
    );
  });
});

describe('what is a use (AC11)', () => {
  const lib = file('lib.ts', lines('export function a() {}', 'export function b() {}'));

  it.each([
    [
      'export clauses',
      'u.ts',
      ["import { a, b } from './lib';", 'export { a };', 'export default b;'],
    ],
    [
      'an exported object',
      'u.ts',
      ["import { a, b } from './lib';", 'export default { a, b, c: a };'],
    ],
    [
      'memo',
      'u.ts',
      ["import { a } from './lib';", "import { memo } from 'react';", 'export default memo(a);'],
    ],
    [
      'CommonJS exports',
      'u.js',
      [
        "const { a, b } = require('./lib');",
        'module.exports = { a, b };',
        'exports.c = a;',
        'module.exports.d = b;',
      ],
    ],
  ])('gives no edge for %s', async (_name, path, text) => {
    const { links } = await resolve([lib, file(path, lines(...text))]);

    expect(links).toEqual([]);
  });

  it('references a function passed as a value, and does not call it', async () => {
    const { links } = await resolve([
      lib,
      file(
        'u.ts',
        lines(
          "import { a } from './lib';",
          'export function run(register: (f: unknown) => void) { register(a); }',
        ),
      ),
    ]);

    expect(links).toEqual(['REFERENCES u.ts|function|run -> lib.ts|function|a reference @ 2:a']);
  });

  it('links a member that is an entity, and else its object', async () => {
    const { links } = await resolve([
      file(
        'm.ts',
        lines(
          "import express from 'express';",
          'export const api = { get() {} };',
          'export const app = express();',
        ),
      ),
      file('u.ts', lines("import { api, app } from './m';", 'api.get();', 'app.use();')),
    ]);

    expect(links).toEqual([
      'CALLS u.ts|file|u.ts -> m.ts|method|api.get call @ 2:api.get()',
      'REFERENCES u.ts|file|u.ts -> m.ts|variable|app reference @ 3:app',
    ]);
  });

  it('makes no link from a module taken whole, whatever its default export is', async () => {
    const { links } = await resolve([
      file('m.ts', 'export default () => {};\n'),
      file('u.ts', lines("import * as ns from './m';", 'export const x = ns;')),
    ]);

    expect(links).toEqual([]);
  });

  it('has an edge from a function to itself', async () => {
    const { links } = await resolve([file('r.ts', 'export function again() { again(); }\n')]);

    expect(links).toEqual(['CALLS r.ts|function|again -> r.ts|function|again call @ 1:again()']);
  });
});

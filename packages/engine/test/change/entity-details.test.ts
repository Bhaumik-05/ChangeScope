import { describe, expect, it } from 'vitest';
import { detectChanges, type IndexedRevision, parseSources } from '../../src/index.ts';
import { runStages } from '../../src/pipelines/run-indexing.ts';
import { lines } from './helpers.ts';

// F06 T3: the rows of AC9 for entities. Every expected list is worked out by hand from the
// "Detail kinds" table of the spec. Files get their detail kinds in T4, so they are left out here.

/** A description, the file, its text in base and in head, and the expected detail kinds by name. */
type Row = [string, string, string, string, Record<string, string[]>];

/**
 * One file, parsed and indexed without Git, which takes seconds for each row. `mern-orders.test.ts`
 * goes through Git.
 */
function revisionOf(path: string, text: string, sha: string): Promise<IndexedRevision> {
  const fileType = path.split('.').at(-1) ?? '';
  const file = { path, package: '.', fileType };
  return runStages(
    {
      snapshot: () => ({
        commitSha: sha,
        files: [{ ...file, role: 'source', roleEvidence: [], contentHash: `${sha}-text` }],
        parsable: [{ ...file, layer: 'unclassified', text }],
        packages: [],
        testFiles: [],
        configFiles: [],
        limitations: [],
      }),
      parse: ({ commitSha, packages, parsable }) =>
        parseSources({ commitSha, packages, files: parsable }),
      resolvers: [],
    },
    { repositoryPath: '.', ref: sha },
  );
}

/** What F06 reports for one file, without the entry of the file itself. */
async function changesIn(path: string, base: string, head: string) {
  const { changedEntities, limitations } = await detectChanges({
    base: await revisionOf(path, base, 'a'.repeat(40)),
    head: await revisionOf(path, head, 'b'.repeat(40)),
    // Only a rename would matter here.
    diff: { files: [], limitations: [] },
  });
  expect(limitations).toEqual([]);
  return changedEntities.filter((e) => !e.key.includes('|file|'));
}

/** The detail kinds of every modified entity but the files. */
async function details(path: string, base: string, head: string) {
  const entities = await changesIn(path, base, head);
  expect(entities.map((e) => e.changeKind)).toEqual(entities.map(() => 'modified'));
  return Object.fromEntries(
    entities.map((e) => [e.key.slice(e.key.lastIndexOf('|') + 1), e.detailKinds]),
  );
}

const check = async (_: string, path: string, base: string, head: string, expected: object) =>
  expect(await details(path, `${base}\n`, `${head}\n`)).toEqual(expected);

/** 40 parameters, so that the signature is cut long before the last one. */
const many = Array.from({ length: 40 }, (_, i) => `parameter${i}: string`).join(', ');

describe('signature (AC9)', { timeout: 60_000 }, () => {
  it.each<Row>([
    ['a parameter added', 'a.js', 'function f(a) {}', 'function f(a, b) {}', { f: ['signature'] }],
    [
      'a parameter renamed',
      'a.js',
      'const f = (a) => 1;',
      'const f = (b) => 1;',
      { f: ['signature'] },
    ],
    [
      'a parameter made optional',
      'a.ts',
      'function f(a: string) {}',
      'function f(a?: string) {}',
      { f: ['signature'] },
    ],
    [
      'a return type',
      'a.ts',
      'function f(): string { return x; }',
      'function f(): number { return x; }',
      { f: ['signature'] },
    ],
    [
      'a type past the 200th code unit',
      'a.ts',
      `function f(${many}, last: string) {}`,
      `function f(${many}, last: number) {}`,
      { f: ['signature'] },
    ],
    [
      'a parameter of a method',
      'a.ts',
      'class A { m(a: string) {} }',
      'class A { m(a: number) {} }',
      { 'A.m': ['signature'] },
    ],
    [
      'a parameter of a wrapped function',
      'a.js',
      'const f = wrap((a) => 1);',
      'const f = wrap((a, b) => 1);',
      { f: ['signature'] },
    ],
    [
      'an overload with another type',
      'a.ts',
      'function f(a: string): void;\nfunction f(a: any) {}',
      'function f(a: number): void;\nfunction f(a: any) {}',
      { f: ['signature'] },
    ],
    [
      'an exported overload with another type',
      'a.ts',
      'export function f(a: string): void;\nexport function f(a: any) {}',
      'export function f(a: number): void;\nexport function f(a: any) {}',
      { f: ['signature'] },
    ],
    [
      'an overload of a method',
      'a.ts',
      'class A { m(a: string): void; m(a: any) {} }',
      'class A { m(a: number): void; m(a: any) {} }',
      { 'A.m': ['signature'] },
    ],
    [
      'an abstract method',
      'a.ts',
      'abstract class A { abstract m(a: string): void; }',
      'abstract class A { abstract m(a: number): void; }',
      { 'A.m': ['signature'] },
    ],
    ['a default added', 'a.js', 'function f(a) {}', 'function f(a = 1) {}', { f: ['signature'] }],
    [
      'a default removed, in TypeScript',
      'a.ts',
      'function f(a = 1) {}',
      'function f(a) {}',
      { f: ['signature'] },
    ],
    [
      'a default added inside a destructuring',
      'a.js',
      'function f({ a }) {}',
      'function f({ a = 1 }) {}',
      { f: ['signature'] },
    ],
    [
      'a parameter and the body',
      'a.js',
      'function f(a) { return a; }',
      'function f(b) { return b; }',
      { f: ['body', 'signature'] },
    ],
  ])('%s', check);
});

describe('body (AC9)', { timeout: 60_000 }, () => {
  it.each<Row>([
    [
      'a statement',
      'a.js',
      'function f() { return 1; }',
      'function f() { return 2; }',
      { f: ['body'] },
    ],
    [
      'the expression of an arrow function',
      'a.js',
      'const f = (a) => a + 1;',
      'const f = (a) => a + 2;',
      { f: ['body'] },
    ],
    [
      'a class field that holds a function',
      'a.js',
      'class A { m = () => 1; }',
      'class A { m = () => 2; }',
      { 'A.m': ['body'] },
    ],
    [
      'a method',
      'a.js',
      'class A { m() { return 1; } }',
      'class A { m() { return 2; } }',
      { 'A.m': ['body'] },
    ],
    ['a changed default', 'a.js', 'function f(a = 1) {}', 'function f(a = 2) {}', { f: ['body'] }],
    [
      'a changed default, in TypeScript',
      'a.ts',
      'function f(a: number = 1) {}',
      'function f(a: number = 2) {}',
      { f: ['body'] },
    ],
    [
      'a changed default inside a destructuring',
      'a.ts',
      'function f({ a = 1 }: P = {}) {}',
      'function f({ a = 2 }: P = {}) {}',
      { f: ['body'] },
    ],
    [
      'parameters laid out differently',
      'a.ts',
      'function f(a: string, b: number) { return 1; }',
      'function f(\n  a: string, // first\n  b: number,\n) { return 2; }',
      { f: ['body'] },
    ],
    [
      'parentheses around one parameter added',
      'a.js',
      'const f = a => a + 1;',
      'const f = (a) => a + 2;',
      { f: ['body'] },
    ],
    [
      'the same, in TypeScript',
      'a.ts',
      'const f = a => a + 1;',
      'const f = (a) => a + 2;',
      { f: ['body'] },
    ],
    [
      'code beside JSX',
      'a.jsx',
      'function App() { log(1); return <p>a</p>; }',
      'function App() { log(2); return <p>a</p>; }',
      { App: ['body'] },
    ],
    [
      'only the nested function',
      'a.js',
      'function f() { function g() { return 1; } }',
      'function f() { function g() { return 2; } }',
      { 'f.g': ['body'] },
    ],
  ])('%s', check);
});

describe('markup (AC9)', { timeout: 60_000 }, () => {
  it.each<Row>([
    [
      'text',
      'a.jsx',
      'function App() { return <p>a</p>; }',
      'function App() { return <p>b</p>; }',
      { App: ['markup'] },
    ],
    [
      'an attribute',
      'a.tsx',
      'const App = () => <p id="a" />;',
      'const App = () => <p id="b" />;',
      { App: ['markup'] },
    ],
    [
      'an expression inside JSX',
      'a.jsx',
      'function App() { return <p>{a + 1}</p>; }',
      'function App() { return <p>{a + 2}</p>; }',
      { App: ['markup'] },
    ],
    [
      'an element inside a callback',
      'a.jsx',
      'const App = () => list.map((x) => <li>a</li>);',
      'const App = () => list.map((x) => <li>b</li>);',
      { App: ['markup'] },
    ],
    [
      'a fragment',
      'a.jsx',
      'const App = () => <>a</>;',
      'const App = () => <>b</>;',
      { App: ['markup'] },
    ],
    [
      'parentheses added around JSX',
      'a.jsx',
      'function App() { return <p>a</p>; }',
      'function App() { return (\n<p>b</p>\n); }',
      { App: ['markup'] },
    ],
    [
      'the same without a block',
      'a.jsx',
      'const App = () => <p>a</p>;',
      'const App = () => ((<p>b</p>));',
      { App: ['markup'] },
    ],
    [
      'the render method of a class',
      'a.jsx',
      'class App { render() { return <p>a</p>; } }',
      'class App { render() { return <p>b</p>; } }',
      { 'App.render': ['markup'] },
    ],
    [
      'JSX and the code beside it',
      'a.jsx',
      'function App() { log(1); return <p>a</p>; }',
      'function App() { log(2); return <p>b</p>; }',
      { App: ['body', 'markup'] },
    ],
    [
      'JSX that is a default',
      'a.jsx',
      'function App({ icon = <i>a</i> }) { return <p />; }',
      'function App({ icon = <i>b</i> }) { return <p />; }',
      { App: ['body', 'markup'] },
    ],
    [
      'JSX in a nested function alone',
      'a.jsx',
      'function App() { const Row = () => <i>a</i>; return <p />; }',
      'function App() { const Row = () => <i>b</i>; return <p />; }',
      { 'App.Row': ['markup'] },
    ],
  ])('%s', check);
});

describe('declaration (AC9)', { timeout: 60_000 }, () => {
  it.each<Row>([
    ['a variable', 'a.js', 'const a = 1;', 'const a = 2;', { a: ['declaration'] }],
    ['`const` to `let`', 'a.js', 'const a = 1;', 'let a = 1;', { a: ['declaration'] }],
    [
      'every variable of a destructuring',
      'a.js',
      'const { a, b } = one;',
      'const { a, b } = two;',
      { a: ['declaration'], b: ['declaration'] },
    ],
    ['a class', 'a.js', 'class A {}', 'class A extends B {}', { A: ['declaration'] }],
    [
      'a decorator of a class',
      'a.ts',
      '@one class A {}',
      '@two class A {}',
      { A: ['declaration'] },
    ],
    [
      'an interface',
      'a.ts',
      'interface A { a: string }',
      'interface A { a: number }',
      { A: ['declaration'] },
    ],
    ['a type', 'a.ts', 'type A = string;', 'type A = number;', { A: ['declaration'] }],
    ['an enum', 'a.ts', 'enum A { One }', 'enum A { One, Two }', { A: ['declaration'] }],
    ['`async` added', 'a.js', 'function f() {}', 'async function f() {}', { f: ['declaration'] }],
    [
      'a decorator of a method',
      'a.ts',
      'class A { @one m() {} }',
      'class A { @two m() {} }',
      { 'A.m': ['declaration'] },
    ],
    [
      'what wraps a function',
      'a.js',
      'const f = one(() => 1);',
      'const f = two(() => 1);',
      { f: ['declaration'] },
    ],
    [
      'a function that becomes an arrow function',
      'a.js',
      'const f = function (a) { return a; };',
      'const f = (a) => { return a; };',
      { f: ['declaration'] },
    ],
    [
      '`async` beside an edited body, which explains it',
      'a.js',
      'function f() {}',
      'async function f() { go(); }',
      { f: ['body'] },
    ],
    [
      '`export` to `export default`, a function',
      'a.js',
      'export function f() {}',
      'export default function f() {}',
      { f: ['declaration'] },
    ],
    [
      '`export` to `export default`, a class',
      'a.js',
      'export class A {}',
      'export default class A {}',
      { A: ['declaration'] },
    ],
    [
      'a component that becomes a class',
      'a.jsx',
      'import React from "react";\nfunction Box() { return <p />; }',
      'import React from "react";\nclass Box extends React.Component { title = 1; }',
      { Box: ['declaration'] },
    ],
  ])('%s', check);
});

describe('exports (AC9)', { timeout: 60_000 }, () => {
  it.each<Row>([
    [
      '`export` added to a function',
      'a.js',
      'function f() {}',
      'export function f() {}',
      { f: ['exports'] },
    ],
    [
      '`export` removed from a function',
      'a.js',
      'export function f() {}',
      'function f() {}',
      { f: ['exports'] },
    ],
    [
      '`export` added to an arrow function',
      'a.js',
      'const f = () => 1;',
      'export const f = () => 1;',
      { f: ['exports'] },
    ],
    [
      '`export` added to an overloaded function',
      'a.ts',
      'function f(a: string): void;\nfunction f(a: any) {}',
      'export function f(a: string): void;\nexport function f(a: any) {}',
      { f: ['exports'] },
    ],
    [
      '`export default` added to a function',
      'a.js',
      'function f() {}',
      'export default function f() {}',
      { f: ['exports'] },
    ],
    ['`export` added to a class', 'a.js', 'class A {}', 'export class A {}', { A: ['exports'] }],
    [
      '`export default` added to a class',
      'a.js',
      'class A {}',
      'export default class A {}',
      { A: ['exports'] },
    ],
    [
      '`export` added to a variable',
      'a.js',
      'const a = 1;',
      'export const a = 1;',
      { a: ['exports'] },
    ],
    [
      '`export` added to an interface',
      'a.ts',
      'interface A {}',
      'export interface A {}',
      { A: ['exports'] },
    ],
    [
      '`export` added to a type',
      'a.ts',
      'type A = string;',
      'export type A = string;',
      { A: ['exports'] },
    ],
    [
      '`export` added to a declared class',
      'a.ts',
      'declare class A {}',
      'export declare class A {}',
      { A: ['exports'] },
    ],
    [
      '`export` added after a decorator',
      'a.ts',
      '@one class A {}',
      '@one export class A {}',
      { A: ['exports'] },
    ],
    [
      '`export` added before a decorator',
      'a.ts',
      '@one() class A {}',
      'export @one() class A {}',
      { A: ['exports'] },
    ],
    [
      'a name added to an export list',
      'a.js',
      'function f() {}',
      'function f() {}\nexport { f };',
      { f: ['exports'] },
    ],
    [
      'a name added to `module.exports`',
      'a.js',
      'function f() {}\nmodule.exports = {};',
      'function f() {}\nmodule.exports = { f };',
      { f: ['exports'] },
    ],
    [
      '`export` added, and the body edited',
      'a.js',
      'function f() { return 1; }',
      'export function f() { return 2; }',
      { f: ['body', 'exports'] },
    ],
    [
      '`export` and `async` added',
      'a.js',
      'function f() {}',
      'export async function f() {}',
      { f: ['declaration', 'exports'] },
    ],
    [
      '`export` added, and a variable edited',
      'a.js',
      'const a = 1;',
      'export const a = 2;',
      { a: ['declaration', 'exports'] },
    ],
    [
      '`export` added, and a decorator edited',
      'a.ts',
      '@one class A {}',
      '@two export class A {}',
      { A: ['declaration', 'exports'] },
    ],
    [
      'a class exported by a list in place of the keyword',
      'a.js',
      'export class A {}',
      'class A {}\nexport { A };',
      { A: [] },
    ],
  ])('%s', check);
});

it('explains each pair of entities that share a name by its own declarations (AC7, AC9)', async () => {
  const changed = await changesIn(
    'a.js',
    lines('function f() { return 0; }', 'function f() { return 1; }', 'function f(a) {}'),
    lines('function f() { return 1; }', 'function f() { return 2; }', 'function f(b) {}'),
  );

  // The one that returns 1 is paired by its hash; the others in source order.
  expect(changed.map((e) => [e.key, e.detailKinds])).toEqual([
    ['.|a.js|function|f#2', ['body']],
    ['.|a.js|function|f#3', ['signature']],
  ]);
});

it('gives an added and a deleted entity no detail kind', async () => {
  const changed = await changesIn(
    'a.js',
    'export function gone() {}\n',
    'export function added(a) {}\n',
  );

  expect(changed.map((e) => [e.changeKind, e.detailKinds])).toEqual([
    ['added', []],
    ['deleted', []],
  ]);
});

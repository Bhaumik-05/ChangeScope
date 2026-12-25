import { describe, expect, it } from 'vitest';
import { parseSources } from '../../src/index.ts';

/** The declarations of one file in source order, as `kind qualifiedName`. */
async function kinds(path: string, ...lines: string[]) {
  const { entities, limitations } = await parseSources({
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
  expect(limitations).toEqual([]);
  return entities
    .filter((e) => e.kind !== 'file')
    .sort(
      (a, b) => a.range.startLine - b.range.startLine || a.range.startColumn - b.range.startColumn,
    )
    .map((e) => `${e.kind} ${e.qualifiedName}`);
}

/** The kind of the one declaration that a sample makes. */
const kindOfApp = async (...lines: string[]) =>
  (await kinds('a.tsx', ...lines)).filter((k) => k.endsWith(' App'));

describe('components (AC4)', () => {
  it.each([
    ['JSX directly', 'const App = () => <div />;'],
    ['a fragment', 'function App() { return <>a</>; }'],
    ['JSX in parentheses', 'function App() { return (\n<p>a</p>\n); }'],
    ['createElement', "function App() { return createElement('div'); }"],
    ['React.createElement', "const App = () => React.createElement('div');"],
    ['a conditional', 'function App({ a }) { return a ? null : <b />; }'],
    ['the right of &&', 'function App({ a }) { return a && <b />; }'],
    ['the right of ||', 'function App({ a }) { return a || <b />; }'],
    ['the right of ??', 'function App({ a }) { return a ?? <b />; }'],
    ['a map callback', 'function App({ a }) { return a.map((x) => <li key={x} />); }'],
    ['a map callback with a block', 'const App = (p) => p.a.map(function (x) { return <li />; });'],
    ['a local variable', 'function App() { const view = <b />; return view; }'],
    ['an assigned variable', 'function App() { let view; view = <b />; return view; }'],
    ['a chain of variables', 'function App() { const a = <b />; const c = a; return c; }'],
    ['an early return', 'function App({ a }) { if (a) { return <b />; } return null; }'],
    ['a wrapper', 'const App = memo(() => <b />);'],
    ['React.memo', 'const App = React.memo(function () { return <b />; });'],
    ['forwardRef', 'const App = React.forwardRef((props, ref) => <input ref={ref} />);'],
  ])('sees %s', async (_name, source) => {
    expect(await kindOfApp(source)).toEqual(['component App']);
  });

  it.each([
    ["import { Component } from 'react';", 'class App extends Component { render() {} }'],
    ["import { PureComponent as Base } from 'react';", 'class App extends Base {}'],
    ["const { Component } = require('react');", 'class App extends Component {}'],
    ["import React from 'react';", 'class App extends React.Component<Props> {}'],
    ['', 'const App = class extends React.PureComponent {};'],
  ])('sees a class component: %s %s', async (imports, source) => {
    expect(await kindOfApp(imports, source)).toEqual(['component App']);
  });

  it.each([
    'export function App() { return <b />; }',
    'export default function App() { return <b />; }',
    'export class App extends React.Component {}',
    'export default class App extends React.PureComponent {}',
  ])('sees an exported declaration: %s', async (source) => {
    expect(await kindOfApp(source)).toEqual(['component App']);
  });

  it('keeps the methods of a class component as methods', async () => {
    expect(
      await kinds('a.jsx', 'class App extends React.Component { render() { return <b />; } }'),
    ).toEqual(['component App', 'method App.render']);
  });
});

describe('each kind (AC4)', () => {
  it('gives the listed kind and qualified name', async () => {
    expect(
      await kinds(
        'a.tsx',
        'function plain() {}',
        'const arrow = function () {};',
        'class Service { run() {} }',
        'interface Props {}',
        'type Id = string;',
        'enum Color { Red }',
        'const limit = 10;',
        'function useCart() {}',
        'const use2FA = () => null;',
        'const handler = asyncHandler(async (req, res) => { const inner = () => 1; });',
        'const Panel = observer(function () { return <div />; });',
        'export function outer() { function Row() { return <tr />; } function useRow() {} }',
      ),
    ).toEqual([
      'function plain',
      'function arrow',
      'class Service',
      'method Service.run',
      'interface Props',
      'type Id',
      'type Color',
      'variable limit',
      'hook useCart',
      'hook use2FA',
      'function handler',
      'function handler.inner',
      'component Panel',
      'function outer',
      'component outer.Row',
      'hook outer.useRow',
    ]);
  });

  it('gives the kinds of exported functions', async () => {
    expect(
      await kinds(
        'a.jsx',
        'module.exports = { useA() {}, List: () => <ul /> };',
        'exports.create = asyncHandler(async (req, res) => {});',
        'exports.useB = () => 1;',
      ),
    ).toEqual(['hook useA', 'component List', 'function create', 'hook useB']);
  });

  it('merges an overloaded component into one entity', async () => {
    expect(
      await kinds(
        'a.tsx',
        'function App(a: string): JSX.Element;',
        'function App(a: any) { return <b />; }',
      ),
    ).toEqual(['component App']);
  });
});

describe('near misses (AC5)', () => {
  it.each([
    ['returns no JSX', 'function App() { return 1; }'],
    ['only passes JSX to a call', 'function App() { return render(<b />); }'],
    ['only passes JSX to a call through a variable', 'function App() { const v = <b />; log(v); }'],
    [
      'has a nested function that returns JSX',
      'function App() { function row() { return <b />; } }',
    ],
    ['returns a function that returns JSX', 'function App() { return () => <b />; }'],
    ['uses the DOM createElement', "function App() { return document.createElement('div'); }"],
    ['returns the left of &&', 'function App() { return <b /> && 1; }'],
    ['has JSX in a variable it does not return', 'function App() { const v = <b />; return 1; }'],
  ])('keeps a capitalised function that %s a function', async (_name, source) => {
    expect(await kindOfApp(source)).toEqual(['function App']);
  });

  it('does not take another Component class for that of React', async () => {
    expect(
      await kindOfApp("import { Component } from './ecs';", 'class App extends Component {}'),
    ).toEqual(['class App']);
  });

  it('needs a capital letter or digit after use', async () => {
    expect(await kinds('a.ts', 'function user() {}', 'function use() {}')).toEqual([
      'function user',
      'function use',
    ]);
  });

  it('keeps other calls as variables', async () => {
    expect(
      await kinds(
        'a.tsx',
        'const ids = items.map(i => i.id);',
        'const two = pair(() => 1, () => 2);',
        'const none = call(handler);',
        'const made = new Lazy(() => 1);',
        'const Card = memo(forwardRef((props, ref) => <b />));',
        'function f() { const local = wrap(() => 1); }',
      ),
    ).toEqual([
      'variable ids',
      'variable two',
      'variable none',
      'variable made',
      'variable Card',
      'function f',
    ]);
  });

  it('gives no entity for what is not a declaration', async () => {
    expect(
      await kinds(
        'a.js',
        "const express = require('express');",
        "router.post('/x', (req, res) => {});",
        'items.forEach((i) => { const local = 1; });',
        "test('a', function () {});",
        'export default asyncHandler(async () => {});',
        'class K { [key]() {} }',
      ),
    ).toEqual(['class K']);
  });
});

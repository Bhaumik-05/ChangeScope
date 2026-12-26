import { describe, expect, it } from 'vitest';
import { parseSources } from '../../src/index.ts';

async function parse(path: string, text: string) {
  const { entities, limitations } = await parseSources({
    commitSha: 'a'.repeat(40),
    packages: [],
    files: [
      {
        path,
        package: '.',
        layer: 'unclassified',
        fileType: path.split('.').pop() ?? '',
        text,
      },
    ],
  });
  expect(limitations).toEqual([]);
  return entities;
}

const byName = async (path: string, lines: string[], end = '\n') =>
  new Map((await parse(path, lines.join(end))).map((e) => [e.qualifiedName, e]));

describe('signatures (AC16)', () => {
  const typed = [
    'export function typed(a: string, b?: number, ...rest: string[]): Promise<void> {}',
    "function destructured({ key = 'abc123', n: { m = 5 } = {} }: Options = {}, [x = 7]) {}",
    'function multiline(o: {',
    '  a: string; // abc123',
    '  b: number;',
    '}): void {}',
    'class K {',
    '  constructor(private readonly size: number = 42) {}',
    '  guard(this: K, value: unknown): value is string { return true; }',
    '}',
    'function overloaded(a: string): void;',
    'function overloaded(a: any, b = 1) {}',
  ];
  const expected = {
    typed: '(a: string, b?: number, ...rest: string[]): Promise<void>',
    destructured: '({ key = …, n: { m = … } = … }: Options = …, [x = …])',
    multiline: '(o: { a: string; b: number; }): void',
    'K.constructor': '(size: number = …)',
    'K.guard': '(this: K, value: unknown): value is string',
    overloaded: '(a: any, b = …)',
  };

  it.each(['\n', '\r\n'])('holds names, types and return type, with %j lines', async (end) => {
    const found = await byName('a.ts', typed, end);

    for (const [name, text] of Object.entries(expected)) {
      expect(found.get(name)?.signature, name).toEqual({ text, truncated: false });
    }
  });

  it('writes the defaults of plain JavaScript as = …', async () => {
    const found = await byName('a.js', [
      "const h = (a, b = load('abc123'), { c = 2 } = {}, ...d) => {};",
      'const one = value => value;',
      'const none = async function () {};',
      "const api = { get(id = 'abc123') {} };",
    ]);

    expect(found.get('h')?.signature?.text).toBe('(a, b = …, { c = … } = …, ...d)');
    expect(found.get('one')?.signature?.text).toBe('(value)');
    expect(found.get('none')?.signature?.text).toBe('()');
    expect(found.get('api.get')?.signature?.text).toBe('(id = …)');
    expect(JSON.stringify([...found.values()])).not.toContain('abc123');
  });

  it('cuts a long signature and marks it', async () => {
    const found = await byName('a.ts', [`function f(${'a'.repeat(300)}: string) {}`]);

    expect(found.get('f')?.signature).toEqual({ text: `(${'a'.repeat(199)}`, truncated: true });
  });

  it('sets them on components and hooks, and on nothing else', async () => {
    const found = await byName('a.tsx', [
      'export function Card({ title }: Props) { return <b />; }',
      'export function useCart(id: string) {}',
      'class Page extends React.Component {}',
      'class Service {}',
      'interface I { m(): void }',
      'type T = () => void;',
      'const limit = 1;',
    ]);

    expect(found.get('Card')?.signature?.text).toBe('({ title }: Props)');
    expect(found.get('useCart')?.signature?.text).toBe('(id: string)');
    expect(found.get('useCart')?.complexity).toBe(1);
    for (const name of ['Page', 'Service', 'I', 'T', 'limit', 'a.tsx']) {
      expect(found.get(name), name).toBeDefined();
      expect(found.get(name)?.signature, name).toBeUndefined();
      expect(found.get(name)?.complexity, name).toBeUndefined();
    }
  });
});

describe('complexity (AC8)', () => {
  it('adds one for each counted construct', async () => {
    const found = await byName('a.js', [
      'function all(a, b) {', //                                          1
      '  if (a) {} else if (b) {}', //                                    3
      '  for (;;) {}', //                                                 4
      '  for (const k in a) {}', //                                       5
      '  for (const v of a) {}', //                                       6
      '  while (a) {}', //                                                7
      '  do {} while (a);', //                                            8
      '  switch (a) { case 1: break; case 2: break; default: break; }', // 10
      '  try {} catch (e) {}', //                                         11
      '  const x = a ? b : 1;', //                                        12
      '  return (a && b) || (a ?? b);', //                                15
      '}',
    ]);

    expect(found.get('all')?.complexity).toBe(15);
  });

  it('does not count optional chaining or a logical assignment', async () => {
    const found = await byName('a.js', ['function f(a) { a ||= 1; return a?.b?.c?.(); }']);

    expect(found.get('f')?.complexity).toBe(1);
  });

  it('adds anonymous callbacks to the enclosing callable, and named functions to none', async () => {
    const found = await byName('a.js', [
      'function outer(a) {',
      '  a.map((x) => x && 1);', //                      +1
      '  a.forEach(function each() { if (a) {} });', //  +1
      '  function inner() { if (a) {} if (a) {} }',
      '  const arrow = () => (a ? 1 : 2);',
      '  class Local { m() { if (a) {} } }',
      '}',
    ]);

    expect(found.get('outer')?.complexity).toBe(3);
    expect(found.get('outer.inner')?.complexity).toBe(3);
    expect(found.get('outer.arrow')?.complexity).toBe(2);
    expect(found.get('outer.Local.m')?.complexity).toBe(2);
  });
});

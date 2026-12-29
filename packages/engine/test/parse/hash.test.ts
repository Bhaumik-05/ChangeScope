import { describe, expect, it } from 'vitest';
import { parseSources } from '../../src/index.ts';

/** The hash of every entity of one file, by `kind qualifiedName`. */
async function hashes(text: string, path = 'a.tsx'): Promise<Record<string, string>> {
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
  expect(limitations, text).toEqual([]);
  return Object.fromEntries(
    entities.map((e) => [
      `${e.kind} ${e.qualifiedName}${e.key.match(/#\d+$/) ?? ''}`,
      e.contentHash,
    ]),
  );
}

/** The entities whose hash differs between two versions, or that only one version has. */
async function changed(before: string, after: string, path?: string): Promise<string[]> {
  const [a, b] = [await hashes(before, path), await hashes(after, path)];
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]).sort();
}

describe('what does not change a hash (AC9)', () => {
  const tidy = `import { x } from './x.ts';

type Kind =
  | 'a'
  | 'b';
type Both = & A & B;
interface Props {
  id: string;
  'on-change'(): void,
}
export const options = { name: "it's", 'data-id': 1, list: [1, 2,], };
export const double = (value) => value * 2;
export function View({ a, b, }: Props) {
  // A comment.
  const sum = (a + b);
  return (
    <ul className="list">
      {/* A comment. */}
      <li>
        Total:   {sum} &amp; more
      </li>
    </ul>
  );
}
class K {
  m() { return call(1, 2,); };
}
`;
  const messy = `import {x} from "./x.ts"
type Kind = 'a' | "b"
type Both = A & B
interface Props { 'id': string, 'on-change'(): void }
export const options = {
  "name": 'it\\'s',
  'data-id': 1,
  list: [
    1,
    2
  ]
}
export const double = value => (value * 2)
export function View({a, b}: Props) {
  const sum = a + b /* a comment */
  return <ul className='list'>
    <li>Total:   {sum} &amp; more</li></ul>
}
class K { m() { return call(1, 2) } }
`;

  it('ignores layout, comments, quotes, commas, semicolons and removable parentheses', async () => {
    const first = await hashes(tidy);

    expect(Object.keys(first)).toHaveLength(9);
    expect(await hashes(messy)).toEqual(first);
    expect(await hashes(tidy.replaceAll('\n', '\r\n'))).toEqual(first);
  });

  it('does the same for JavaScript', async () => {
    expect(await changed('const f = (x) => x;\n', 'const f = x => x\n', 'a.js')).toEqual([]);
  });

  it('joins the lines of JSX text as React does', async () => {
    const wrapped = 'const A = () => (\n  <p>\n    a &amp;\n    b\n  </p>\n);\n';

    expect(await changed(wrapped, 'const A = () => <p>a &amp; b</p>;\n')).toEqual([]);
  });

  it.each([
    ['a moved line break after return', 'return a', 'return\n a'],
    ['grouping parentheses', 'return (a + b) * c', 'return a + b * c'],
    ['parentheses that end an optional chain', 'return (a?.b).c', 'return a?.b.c'],
    ['a space between elements', 'return <p><b /> <i /></p>', 'return <p><b /><i /></p>'],
    ['a space in JSX text', 'return <p>a b</p>', 'return <p>ab</p>'],
    ['a space in a string', "return 'a b'", "return 'ab'"],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the sample is source code.
    ['a space in a template', 'return `${a} `', 'return `${a}`'],
    ['a hole in an array', 'return [a, ,]', 'return [a,]'],
    ['a moved loop clause', 'for (; a; ) {}', 'for (;; a) {}'],
    ['an empty loop body', 'while (a); b()', 'while (a) b()'],
  ])('sees %s', async (_name, before, after) => {
    const body = (code: string) => `function f() {\n  ${code};\n}\n`;

    expect(await changed(body(before), body(after))).toEqual(['function f']);
  });
});

describe('parentheses around an optional chain (AC9)', () => {
  const body = (code: string) => `function f() {\n  ${code};\n}\n`;

  it.each([
    ['returned JSX', 'return <p>{a?.b}</p>', 'return (\n    <p>{a?.b}</p>\n  )'],
    ['JSX of an arrow function', 'g(() => <p>{a?.b}</p>)', 'g(() => (<p>{a?.b}</p>))'],
    [
      'JSX in a map',
      'return <ul>{a.map((x) => <li>{x?.b}</li>)}</ul>',
      'return <ul>{a.map((x) => (<li>{x?.b}</li>))}</ul>',
    ],
    ['a returned chain', 'return a?.b', 'return (a?.b)'],
    ['an index', 'return a[b?.c]', 'return a[(b?.c)]'],
  ])('do not change a hash around %s', async (_name, plain, wrapped) => {
    expect(await changed(body(plain), body(wrapped))).toEqual([]);
  });

  it.each([
    ['a property', 'return (a?.b).c', 'return a?.b.c'],
    ['a call', 'return (a?.b)()', 'return a?.b()'],
    ['an index', 'return (a?.b)[0]', 'return a?.b[0]'],
    ['a property, when doubled', 'return ((a?.b)).c', 'return a?.b.c'],
    ['a non-null assertion', 'return (a?.b)!.c', 'return a?.b!.c'],
  ])('change the hash before %s', async (_name, wrapped, plain) => {
    expect(await changed(body(wrapped), body(plain))).toEqual(['function f']);
  });
});

describe('a space written as {" "} (AC9)', () => {
  const view = (inner: string) => `const A = ({ n }) => ${inner};\n`;

  it.each([
    ['before an element', '<p>Hello <b>x</b></p>', '<p>\n    Hello{" "}\n    <b>x</b>\n  </p>'],
    ['after an element', '<p><b>x</b> more</p>', '<p>\n    <b>x</b>{" "}\n    more\n  </p>'],
    ['before an expression', '<p>Total: {n}</p>', "<p>\n    Total:{' '}\n    {n}\n  </p>"],
    ['between two elements', '<p><b /> <i /></p>', '<p>\n    <b />{" "}\n    <i />\n  </p>'],
    ['in a fragment', '<>a <b /></>', '<>\n    a{" "}\n    <b />\n  </>'],
  ])('hashes like the space itself %s', async (_name, plain, formatted) => {
    expect(await changed(view(plain), view(formatted), 'a.jsx')).toEqual([]);
  });

  it.each([
    [
      'before an element',
      '<p>\n    Hello{" "}\n    <b>x</b>\n  </p>',
      '<p>\n    Hello\n    <b>x</b>\n  </p>',
    ],
    ['between two elements', '<p><b />{" "}<i /></p>', '<p><b /><i /></p>'],
    ['in an attribute', '<p title={" "} />', '<p title={""} />'],
  ])('is still seen when it is removed %s', async (_name, before, after) => {
    expect(await changed(view(before), view(after), 'a.jsx')).toContain('component A');
  });
});

describe('own tokens only (AC10)', () => {
  const source = `import { x } from './x.ts';

@sealed
class Store {
  count = 0;

  @log
  add() { return 1; }

  remove() { return 2; }
}

export function outer() {
  const step = () => 3;
  return step();
}

export const api = {
  get() { return 4; },
  limit: 5,
};

export const { first, second } = load(6);
export function over(a: string): void;
export function over(a: any) {}
start(7);
`;
  const edit = (from: string, to: string) => {
    expect(source).toContain(from);
    return changed(source, source.replace(from, to), 'a.ts');
  };

  it.each([
    ['inside a method', 'return 1', 'return 10', ['method Store.add']],
    ['to the decorator of a method', '@log', '@trace', ['method Store.add']],
    ['to the decorator of a class', '@sealed', '@frozen', ['class Store']],
    ['to a field of a class', 'count = 0', 'count = 10', ['class Store']],
    ['inside a nested function', '=> 3', '=> 30', ['function outer.step']],
    ['around a nested function', 'return step()', 'return step() + 1', ['function outer']],
    ['inside a function of an object', 'return 4', 'return 40', ['method api.get']],
    ['to another property of that object', 'limit: 5', 'limit: 50', ['variable api']],
    ['to a destructured value', 'load(6)', 'load(60)', ['variable first', 'variable second']],
    ['to an overload', '(a: string)', '(a: number)', ['function over']],
    ['outside every declaration', 'start(7)', 'start(70)', ['file a.ts']],
    ['to an import', "from './x.ts'", "from './y.ts'", ['file a.ts']],
  ])('gives an edit %s to that entity only', async (_name, from, to, expected) => {
    expect(await edit(from, to)).toEqual(expected);
  });

  it.each([
    ['a method is added', '  remove()', '  clear() {}\n  remove()', ['method Store.clear']],
    ['a method is removed', '  remove() { return 2; }\n', '', ['method Store.remove']],
    ['a function is added', 'start(7);', 'function extra() {}\nstart(7);', ['function extra']],
    [
      'a nested function is added',
      '  return step',
      '  function g() {}\n  return step',
      ['function outer.g'],
    ],
    [
      'a function of an object is added first',
      '  get()',
      '  set() {},\n  get()',
      ['method api.set'],
    ],
  ])('changes no other hash when %s', async (_name, from, to, expected) => {
    expect(await edit(from, to)).toEqual(expected);
  });

  it.each(['const', 'export const'])(
    'changes no other hash when two functions are added in one %s statement',
    async (keyword) => {
      const added = `${keyword} one = () => 1,\n  two = () => 2;\nstart(7);`;

      expect(await edit('start(7);', added)).toEqual(['function one', 'function two']);
    },
  );

  it('changes no hash when declarations move', async () => {
    const add = '  @log\n  add() { return 1; }\n';
    const remove = '  remove() { return 2; }\n';
    const moved = source.replace(add, '').replace(remove, `${remove}\n${add}`);
    const last = moved.replace('start(7);\n', '').replace('@sealed', 'start(7);\n\n@sealed');

    expect(last).not.toBe(source);
    expect(await changed(source, last, 'a.ts')).toEqual([]);
  });
});

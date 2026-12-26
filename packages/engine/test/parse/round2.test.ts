import { describe, expect, it } from 'vitest';
import { parseSources } from '../../src/index.ts';

// One test for each failure that the second verification of F03 found. Expected results are worked
// out by hand. The limit of the slow cases is generous: it fails on work that grows with the square
// of the size.
const limit = 30_000;

async function parse(...files: [path: string, text: string][]) {
  return parseSources({
    commitSha: 'a'.repeat(40),
    packages: [],
    files: files.map(([path, text]) => ({
      path,
      package: '.',
      layer: 'unclassified' as const,
      fileType: path.split('.').pop() ?? '',
      text,
    })),
  });
}

/** `kind key` of each declaration, with `+` on the exported ones. */
async function declared(path: string, text: string) {
  const { entities } = await parse([path, text]);
  return entities
    .filter((e) => e.kind !== 'file' && e.kind !== 'document')
    .map((e) => `${e.exported ? '+' : ''}${e.kind} ${e.key.split('|')[3]}`)
    .sort();
}

const hashOf = async (path: string, text: string, name: string) =>
  (await parse([path, text])).entities.find((e) => e.name === name)?.contentHash;

const exportsOf = async (path: string, text: string) =>
  (await parse([path, text])).files[0]?.exports.map((e) => `${e.local ?? '-'}>${e.exported}`);

const codes = async (path: string, text: string) =>
  (await parse([path, text])).limitations.map((l) => l.code);

describe('a declarator added beside another', () => {
  it.each([
    ['const a = 1;', 'const a = 1, f = () => 1;', 'a'],
    ['export const a = () => 1;', 'export const a = () => 1, f = () => 2;', 'a'],
    ['const x = load(), y = () => 1;', 'const x = load();', 'x'],
    ['const x = load();', "const x = load(), m = require('m');", 'x'],
    ['const { p } = o;', 'const { p } = o, q = 1;', 'p'],
  ])('leaves the hash of the other: %j to %j', async (before, after, name) => {
    expect(await hashOf('a.js', after, name)).toBeDefined();
    expect(await hashOf('a.js', after, name)).toBe(await hashOf('a.js', before, name));
  });
});

describe('components', () => {
  it.each([
    'function Foo(a) { let el = <b />; { const [el] = a; return el; } }',
    'function Foo(a) { let el = <b />; { const { el } = a; return el; } }',
    'function Foo(a) { let el = <b />; for (const el of a) { return el; } return 1; }',
    'function Foo(a) { let el = <b />; try { a(); } catch (el) { return el; } return 1; }',
    'function Foo() { let el = <b />; { function el() {} return el; } }',
  ])('are not made by a variable that another one hides: %s', async (text) => {
    expect(await declared('a.jsx', `${text}\n`)).toContain('function Foo');
  });

  it('are still made by a variable of a loop body', async () => {
    const text = 'function Foo(a) { for (const x of a) { const el = <b />; return el; } }\n';

    expect(await declared('a.jsx', text)).toEqual(['component Foo']);
  });

  it.each([
    'export default memo(function App() { return <b />; });',
    'module.exports = memo(function App() { return <b />; });',
  ])('are found in %s', async (text) => {
    expect(await declared('a.jsx', `${text}\n`)).toEqual(['+component App']);
    expect(await exportsOf('a.jsx', `${text}\n`)).toEqual([
      `App>${text.startsWith('module') ? '=' : 'default'}`,
    ]);
  });

  it('gives a wrapped anonymous default export the name default', async () => {
    const text = 'export default React.memo(() => <b />);\n';

    expect(await declared('a.jsx', text)).toEqual(['+function default']);
  });

  it('are made by memo with a comparison', async () => {
    const text = 'export const Row = memo(({ a }) => <li />, (x, y) => x.a === y.a);\n';

    expect(await declared('a.jsx', text)).toEqual(['+component Row']);
  });

  it('are exported by memo with a comparison', async () => {
    const text = 'function App() { return <b />; }\nexport default memo(App, areEqual);\n';

    expect(await declared('a.jsx', text)).toEqual(['+component App']);
    expect(await exportsOf('a.jsx', text)).toEqual(['App>default']);
  });
});

describe('what a wrapper does not export', () => {
  it.each(['PORT', 'URL'])('is a constant such as %s', async (name) => {
    const text = `const ${name} = 3;\nmodule.exports = start(${name});\n`;

    expect(await declared('a.js', text)).toEqual([`variable ${name}`]);
  });
});

describe('export records of values with no local name', () => {
  it.each([
    ['module.exports = { list: controller.list };', ['->list']],
    ['exports.total = compute(items);', ['->total']],
    ['module.exports = { total: 0 };', ['->total']],
    ['exports.a = exports.b = compute();', ['->a', '->b']],
  ])('name none in %s', async (statement, expected) => {
    const text = `function list() {}\nfunction total() {}\n${statement}\n`;

    expect(await exportsOf('a.js', text)).toEqual(expected);
  });

  it('name the entity that an inline function makes', async () => {
    const text = 'module.exports = { list: () => 1, get() {} };\nexports.one = wrap(() => 1);\n';

    expect(await exportsOf('a.js', text)).toEqual(['list>list', 'get>get', 'one>one']);
  });
});

describe('templates', () => {
  it.each(['{% if a %}on{% endif %}', '<?= $x ?>', '{# c #}', '{{ a }}', '<%= a %>', '${a}'])(
    'gives no class name for %s',
    async (filled) => {
      const { files } = await parse(['a.html', `<p class="x ${filled} y"></p>\n`]);

      expect(files[0]?.references.map((r) => r.value)).toEqual(['x', 'y']);
    },
  );
});

describe('the grammar workarounds', () => {
  it.each([
    'const A = () => <p>a && b</p>;\n',
    'const A = () => <p>x &= y</p>;\n',
    'const A = () => <p>a & b && c</p>;\n',
    'const A = (x, y) => <p title={x && y}>a && b {x & y}</p>;\n',
  ])('read %j', async (text) => {
    expect(await codes('a.jsx', text)).toEqual([]);
  });

  it.each(['<p>a && b</p>\n', '<p>Q&A && more</p>\n'])('read the HTML text %j', async (text) => {
    expect(await codes('a.html', text)).toEqual([]);
  });

  it.each([
    ['a.js', "export type * from './a';\n"],
    ['a.jsx', 'export default abstract class A {}\n'],
  ])('leave TypeScript in %s as an error', async (path, text) => {
    expect(await codes(path, text)).toContain('PARSE_ERROR');
  });
});

describe('hostile files', () => {
  it.each([
    ['a deep destructuring', 'a.js', `const ${'{a:'.repeat(10_000)}b${'}'.repeat(10_000)} = x;\n`],
    [
      'nested maps',
      'a.jsx',
      `function C() { return ${'x.map(() => '.repeat(5000)}<b />${')'.repeat(5000)}; }\n`,
    ],
    ['nested blocks', 'a.jsx', `function Foo() {${'{'.repeat(30_000)}${'}'.repeat(30_000)}}\n`],
    [
      'many rules in one at-rule',
      'a.css',
      `@media (max-width: 600px) {\n${'.btn { color: red; }\n'.repeat(8000)}}\n`,
    ],
    [
      'a chain of variables',
      'a.jsx',
      `function C() { const v0 = 1; ${Array.from({ length: 8000 }, (_, i) => `const v${i + 1} = v${i};`).join(' ')} return v8000; }\n`,
    ],
    [
      'a wide destructuring',
      'a.js',
      `const [${Array.from({ length: 5000 }, (_, i) => `a${i}`).join(',')}] = x;\n`,
    ],
    ['a long run of spaces', 'a.jsx', `const A = () => <p>\na${' '.repeat(500_000)}b\n</p>;\n`],
    ['unclosed template marks', 'a.html', `<a class="${'{{'.repeat(400_000)}">x</a>\n`],
    ['nested arrows', 'a.js', `${'const f = () => {'.repeat(8000)}${'}'.repeat(8000)}\n`],
    ['nested CSS rules', 'a.css', `${'a{'.repeat(100_000)}${'}'.repeat(100_000)}\n`],
  ])(
    'ends on %s, and keeps the other files',
    async (_name, path, text) => {
      expect(text.length).toBeLessThan(1_000_000);
      const { entities } = await parse([path, text], ['ok.js', 'function ok() {}\n']);

      expect(entities.map((e) => e.name)).toContain('ok');
    },
    limit,
  );
});

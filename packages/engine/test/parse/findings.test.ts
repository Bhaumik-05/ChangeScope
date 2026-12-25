import { describe, expect, it } from 'vitest';
import { enclosingEntity, parseSources } from '../../src/index.ts';

// One test for each failure that verification of F03 found. Expected results are worked out by hand.

async function parse(path: string, text: string) {
  const result = await parseSources({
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
  const [file] = result.files;
  if (!file) throw new Error('The file was not parsed.');
  return { ...result, file };
}

/** `kind key` of each declaration, with `+` on the exported ones. */
async function declared(path: string, text: string) {
  const { entities } = await parse(path, text);
  return entities
    .filter((e) => e.kind !== 'file' && e.kind !== 'document')
    .map((e) => `${e.exported ? '+' : ''}${e.kind} ${e.key.split('|')[3]}`)
    .sort();
}

const hashes = async (path: string, text: string) =>
  (await parse(path, text)).entities.map((e) => `${e.key} ${e.contentHash}`);

const bound = async (path: string, text: string) =>
  (await parse(path, text)).file.imports.map((i) => i.names.map((n) => `${n.imported}>${n.local}`));

const exportsOf = async (path: string, text: string) =>
  (await parse(path, text)).file.exports.map((e) => `${e.local}>${e.exported}`);

describe('false facts', () => {
  it('does not take a name from a member of a module for one of the module', async () => {
    const { file } = await parse('a.js', "const { Router } = require('lib').express;\n");

    expect(file.imports.map((i) => i.names)).toEqual([
      [{ imported: 'express', members: ['Router'], local: 'Router' }],
    ]);
  });

  it('keeps an export list inside a namespace to that namespace', async () => {
    expect(
      await declared('a.ts', 'function foo() {}\nnamespace N { const foo = 1; export { foo }; }\n'),
    ).toEqual(['function foo', 'variable N.foo']);
    expect(
      await declared(
        'a.ts',
        "function foo() {}\ndeclare module 'x' { const foo: string; export default foo; }\n",
      ),
    ).toEqual(['function foo', 'variable foo']);
  });

  it('does not take the variable of an inner block for the one that is returned', async () => {
    expect(
      await declared(
        'a.tsx',
        'function B(y) { if (y) { const v = <a />; } const v = 1; return v; }\n',
      ),
    ).toEqual(['function B']);
    expect(
      await declared('b.tsx', 'function C(y) { let v = 1; if (y) { v = <a />; } return v; }\n'),
    ).toEqual(['component C']);
  });
});

describe('edits that a hash must see', () => {
  it.each([
    ['const to let', 'const a = 1, b = 2;\n', 'let a = 1, b = 2;\n'],
    ['export', 'const a = () => 1, b = 2;\n', 'export const a = () => 1, b = 2;\n'],
  ])('sees %s in a statement with several declarators', async (_name, before, after) => {
    expect(await hashes('a.ts', after)).not.toEqual(await hashes('a.ts', before));
  });

  it('sees a backslash in a JSX attribute', async () => {
    expect(await hashes('a.jsx', 'const A = () => <p t="\\\'" />;\n')).not.toEqual(
      await hashes('a.jsx', 'const A = () => <p t="\'" />;\n'),
    );
  });

  it('sees the parentheses that make a directive an expression', async () => {
    expect(await hashes('a.js', "('use strict');\n")).not.toEqual(
      await hashes('a.js', "'use strict';\n"),
    );
  });
});

describe('what must not change a hash or reach a signature', () => {
  it.each([
    ['<p>a{/* c */}b</p>', '<p>ab</p>'],
    ['<p>a\n{/* c */}\nb</p>', '<p>ab</p>'],
  ])('ignores a comment inside JSX text: %j', async (commented, plain) => {
    expect(await hashes('a.jsx', `const A = () => ${commented};\n`)).toEqual(
      await hashes('a.jsx', `const A = () => ${plain};\n`),
    );
  });

  it('leaves an HTML-style comment out of a signature', async () => {
    const { entities } = await parse('a.js', 'function f(<!-- hidden\n a) {}\n');

    expect(entities.find((e) => e.kind === 'function')?.signature?.text).toBe('(a)');
    expect(JSON.stringify(entities)).not.toContain('hidden');
  });
});

describe('exports', () => {
  it('marks the bindings of a default object', async () => {
    expect(
      await declared('a.js', 'function f() {}\nfunction g() {}\nexport default { f, other: g };\n'),
    ).toEqual(['+function f', '+function g']);
  });

  it.each([
    'export default memo(App);',
    'export default React.forwardRef(App);',
    'export default withRouter(App);',
    'module.exports = memo(App);',
  ])('marks the binding inside %s', async (form) => {
    const text = `function App() { return <b />; }\n${form}\n`;

    expect(await declared('a.jsx', text)).toEqual(['+component App']);
    expect(await exportsOf('a.jsx', text)).toEqual([
      `App>${form.startsWith('module') ? '=' : 'default'}`,
    ]);
  });

  it('does not export the argument of another call', async () => {
    expect(await declared('a.js', 'const config = {};\nexport default start(config);\n')).toEqual([
      'variable config',
    ]);
  });

  it('records every name of a chained assignment', async () => {
    const text = 'exports.a = exports.b = function () {};\n';

    expect(await declared('a.js', text)).toEqual(['+function a']);
    expect(await exportsOf('a.js', text)).toEqual(['a>a', 'a>b']);
  });

  it('takes a declarator that also assigns an export as that function', async () => {
    const text = 'const foo = exports.foo = function () {};\n';

    expect(await declared('a.js', text)).toEqual(['+function foo']);
    expect(await exportsOf('a.js', text)).toEqual(['foo>foo']);
  });

  it.each([
    ['module.exports = {', '', 'function create'],
    ['export default {', 'default.', 'method default.create'],
  ])('makes an entity of a wrapped function in %s … }', async (open, _prefix, expected) => {
    const text = `${open} create: asyncHandler(async (req, res) => {}) };\n`;
    const { entities } = await parse('a.js', text);

    expect((await declared('a.js', text)).map((d) => d.replace('+', ''))).toEqual([expected]);
    expect(entities.find((e) => e.name === 'create')?.signature?.text).toBe('(req, res)');
  });
});

describe('merged declarations', () => {
  it('keeps an abstract or ambient getter and setter apart', async () => {
    expect(
      await declared('a.ts', 'declare class A { get x(): string; set x(v: string); }\n'),
    ).toEqual(['class A', 'method A.x', 'method A.x#2']);
  });

  it('keeps the functions of two declared modules apart', async () => {
    const text = [
      "declare module 'a' { function f(x: string): void }",
      "declare module 'b' { function f(x: number): void }",
      '',
    ].join('\n');

    expect(await declared('a.ts', text)).toEqual(['function f', 'function f#2']);
  });
});

describe('enclosing entity', () => {
  it('is the file in a field of a class component', async () => {
    const text = 'class App extends React.Component { state = load(); render() { return 1; } }\n';
    const { entities } = await parse('a.jsx', text);
    const at = (part: string) =>
      enclosingEntity(entities, 'a.jsx', { line: 1, column: text.indexOf(part) + 1 })
        ?.qualifiedName;

    expect(at('load')).toBe('a.jsx');
    expect(at('return')).toBe('App.render');
  });
});

describe('smaller records and kinds', () => {
  it('binds a renamed name that has a default', async () => {
    expect(await bound('a.js', "const { a: b = 1 } = require('m');\n")).toEqual([['a>b']]);
  });

  it('takes a member read with brackets for an import binding', async () => {
    const text = 'const y = require("x")["z"];\n';

    expect(await declared('a.js', text)).toEqual([]);
    expect(await bound('a.js', text)).toEqual([['z>y']]);
  });

  it.each(["import * as R from 'react';", "import R from 'react';"])(
    'sees a class component after %s',
    async (line) => {
      expect(await declared('a.tsx', `${line}\nclass A extends R.Component {}\n`)).toEqual([
        'component A',
      ]);
    },
  );

  it('records a templated source or stylesheet without a value', async () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the sample is source code.
    const text = '<link rel="stylesheet" href="${base}/a.css"><script src="{{ s }}"></script>\n';
    const { file } = await parse('a.html', text);

    expect(file.references.map((r) => [r.type, r.value, r.range.startColumn])).toEqual([
      ['stylesheet', undefined, 30],
      ['script', undefined, 58],
    ]);
  });
});

describe('valid code that the grammars reject', () => {
  it('reads a plain & in JSX text', async () => {
    const text = 'export default function Footer() {\n  return <h1>Terms & Conditions</h1>;\n}\n';
    const { entities, limitations } = await parse('a.jsx', text);

    expect(limitations).toEqual([]);
    expect(entities.map((e) => e.kind).sort()).toEqual(['component', 'file']);
    expect(await hashes('a.jsx', text)).not.toEqual(await hashes('a.jsx', text.replace('&', 'x')));
  });

  it('reads it in TSX too, and leaves the operators alone', async () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the sample is source code.
    const text = 'const F = (a, b) => <p title={`${a & b}`}>R&D {a && b}</p>;\n';

    expect((await parse('a.tsx', text)).limitations).toEqual([]);
  });

  it.each(['<p>Tom & Jerry</p>\n', '<p>a < b</p>\n'])('reads the HTML text %j', async (text) => {
    expect((await parse('a.html', text)).limitations).toEqual([]);
    expect(await hashes('a.html', text)).not.toEqual(
      await hashes('a.html', text.replace(/[&<] /, 'x ')),
    );
  });

  it('reads an anonymous abstract class as the default export', async () => {
    const { limitations } = await parse('a.ts', 'export default abstract class {}\n');

    expect(limitations).toEqual([]);
    expect(await declared('a.ts', 'export default abstract class {}\n')).toEqual([
      '+class default',
    ]);
  });

  it('reads export type *', async () => {
    const { limitations, file } = await parse('a.ts', "export type * from './a.ts';\n");

    expect(limitations).toEqual([]);
    expect(file.imports.map((i) => [i.specifier, i.reexport])).toEqual([['./a.ts', true]]);
  });

  it('still reports a real error beside a plain &', async () => {
    const { limitations } = await parse('a.jsx', 'const A = () => <p>R & D</p>;\nconst b = ;\n');

    expect(limitations.map((l) => l.range?.startLine)).toEqual([2]);
  });
});

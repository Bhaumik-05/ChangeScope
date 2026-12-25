import { describe, expect, it } from 'vitest';
import { parseSources } from '../../src/index.ts';

// One test for each failure that the fifth verification of F03 found. Expected results are worked
// out by hand.
async function parse(path: string, text: string) {
  return parseSources({
    commitSha: 'a'.repeat(40),
    packages: [],
    files: [
      {
        path,
        package: '.',
        layer: 'unclassified' as const,
        fileType: path.split('.').pop() ?? '',
        text,
      },
    ],
  });
}

/** `kind name` of each declaration, with `+` on the exported ones. */
async function declared(text: string) {
  const { entities } = await parse('a.jsx', text);
  return entities
    .filter((e) => e.kind !== 'file')
    .map((e) => `${e.exported ? '+' : ''}${e.kind} ${e.name}`)
    .sort();
}

const exportsOf = async (text: string) =>
  (await parse('a.jsx', text)).files[0]?.exports.map((e) => `${e.local ?? '-'}>${e.exported}`);

describe('memo and forwardRef around each other', () => {
  const input = '(props, ref) => <input ref={ref} />';

  it('make a component of a binding', async () => {
    const text = `const Field = React.memo(React.forwardRef(${input}));\nexport { Field };\n`;

    expect(await declared(text)).toEqual(['+component Field']);
  });

  it('make an entity of a default export', async () => {
    const text = `export default memo(forwardRef(${input}));\n`;

    expect(await declared(text)).toEqual(['+function default']);
    expect(await exportsOf(text)).toEqual(['default>default']);
  });

  it('export the name inside both', async () => {
    const text = `function Field(props, ref) { return <input ref={ref} />; }\nexport default memo(forwardRef(Field));\n`;

    expect(await declared(text)).toEqual(['+component Field']);
    expect(await exportsOf(text)).toEqual(['Field>default']);
  });
});

describe('bound names (AC13)', () => {
  const imported = async (text: string) =>
    (await parse('a.js', text)).files[0]?.imports.map((i) =>
      i.names.map((n) => `${n.imported}>${n.local}`),
    );

  it('are written without quotes, and a computed key binds none', async () => {
    const text = "const { 'Content-Type': type, [KEY]: value, 2: two } = require('./h');\n";

    expect(await imported(text)).toEqual([['Content-Type>type', '2>two']]);
  });

  it('of an import and an export list are written without quotes', async () => {
    expect(await imported("import { 'a b' as c } from './d';\n")).toEqual([['a b>c']]);
    expect(await exportsOf('const q = 1;\nexport { q as "a b" };\n')).toEqual(['q>a b']);
  });
});

describe('quotes on a numeric key (AC9)', () => {
  const hashOfA = async (text: string) =>
    (await parse('a.js', text)).entities.find((e) => e.name === 'a')?.contentHash;

  it.each(['200', '0'])('do not change the hash of %s', async (key) => {
    expect(await hashOfA(`const a = { '${key}': 'ok' };\n`)).toBe(
      await hashOfA(`const a = { ${key}: 'ok' };\n`),
    );
  });

  it('change it where the number is written another way than the key', async () => {
    // `1.0` is the key "1", not "1.0".
    expect(await hashOfA("const a = { '1.0': 1 };\n")).not.toBe(
      await hashOfA('const a = { 1.0: 1 };\n'),
    );
  });
});

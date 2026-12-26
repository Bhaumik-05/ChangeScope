import { describe, expect, it } from 'vitest';
import { parseSources } from '../../src/index.ts';

async function parse(text: string) {
  return parseSources({
    commitSha: 'a'.repeat(40),
    packages: [],
    files: [
      {
        path: 'a.css',
        package: '.',
        layer: 'unclassified' as const,
        fileType: 'css',
        text: `${text}\n`,
      },
    ],
  });
}

const facts = async (text: string) =>
  (await parse(text)).entities.map((e) => `${e.key} ${e.contentHash}`).sort();

describe('an address that is not quoted (AC11)', () => {
  it.each([
    '.a { background: url(../img/bg.png); }',
    '.a { background: url(./a.png) no-repeat; }',
    '.a { background: url( ./a.png ); }',
    '.a { background: URL(../../assets/images/bg.jpg); }',
    '.a { --bg: url(./a.png); }',
    '.a { background: url(.a.png); }',
    '.a { background: url(/1.png); }',
    '.a { background: url(/v/1.50/a.png); }',
    '@media (min-width: 1px) { .a { background: url(./a.png); } }',
    '.b { .a { background: url(./a.png); } }',
    '.a { background: url(./a.png), url(../b.svg#Icon); content: "url(./c)"; }',
  ])('keeps the rule in %j', async (text) => {
    const { entities, limitations } = await parse(text);

    expect(limitations).toEqual([]);
    expect(entities.filter((e) => e.kind === 'selector').map((e) => e.name)).toContain('.a');
  });

  it('parses a font face and an import, and still records the specifier', async () => {
    const { files, limitations } = await parse(
      '@import url(./base.css);\n@font-face { src: url(./f/Inter.woff2) format("woff2"); }',
    );

    expect(limitations).toEqual([]);
    expect(files[0]?.imports.map((i) => i.specifier)).toEqual(['./base.css']);
  });

  it.each([
    ['.a { background: url(./a.png); }', '.a { background: url(./b.png); }'],
    ['.a { background: url(./A.png); }', '.a { background: url(./a.png); }'],
    ['.a { background: url(./a.png); }', '.a { background: url(../a.png); }'],
    ['.a { background: url(/1.50/a.png); }', '.a { background: url(/1.5/a.png); }'],
    ['.a { x: url(./a.png) url(#Add); }', '.a { x: url(./a.png) url(#add); }'],
    [
      '.a { x: url(./a.png); content: "url(./c)"; }',
      '.a { x: url(./a.png); content: "url(./d)"; }',
    ],
    ['@font-face { src: url(./a.woff2); }', '@font-face { src: url(./b.woff2); }'],
  ])('sees the change from %j to %j', async (before, after) => {
    expect(await facts(after)).not.toEqual(await facts(before));
  });

  it('gives the same hash as a second spelling of the layout', async () => {
    expect(await facts('.a{background:url(./a.png)}')).toEqual(
      await facts('.a {\n  background: url(./a.png);\n}'),
    );
  });
});

describe('other valid CSS that the grammar rejects (AC11)', () => {
  it.each([
    '.a { fill: url(#gradient); }',
    '.a { filter: url(#blur-1) url( #a ); }',
    '.a:nth-child(2n-1) { x: y }',
    '.a:nth-child(2n - 1) { x: y }',
    '.a:nth-last-of-type(-n + 3) { x: y }',
    '@source "../x";\n.a { x: y }',
    "@source './**/*.{js,jsx}';\n.a { x: y }",
    '@source inline("underline");\n.a { x: y }',
    '@config "../tailwind.config.js";\n.a { x: y }',
    '@plugin "daisyui";\n.a { x: y }',
    '@plugin "daisyui" {\n  themes: light;\n}\n.a { x: y }',
    '@reference "../app.css";\n.a { x: y }',
    '@custom-variant dark (&:where(.dark, .dark *));\n.a { x: y }',
    '@custom-variant fine (@media (pointer: fine));\n.a { x: y }',
    '@utility tab-* { tab-size: --value(integer); }\n.a { x: y }',
    '@import "tailwindcss" source("../src");\n.a { x: y }',
    '@import "tailwindcss" prefix(tw);\n.a { x: y }',
  ])('keeps the rule in %j', async (text) => {
    const { entities, limitations } = await parse(text);

    expect(limitations).toEqual([]);
    expect(entities.filter((e) => e.kind !== 'file')).toHaveLength(1);
  });

  it('names a rule as it is written', async () => {
    const { entities } = await parse('li:nth-child(2n - 1) { x: y }');

    expect(entities.map((e) => e.name)).toContain('li:nth-child(2n - 1)');
  });

  it.each([
    ['.a:nth-child(2n-1) { x: y }', '.a:nth-child(2n-2) { x: y }'],
    ['.a:nth-child(2n+1) { x: y }', '.a:nth-child(3n+1) { x: y }'],
    ['li:nth-child(2n+1) { x: y }', 'li:nth-child(2n+2) { x: y }'],
    ['.a { fill: url(#gradient); }', '.a { fill: url(#Gradient); }'],
    ['@source "../x";', '@source "../y";'],
    ['@plugin "a";', '@plugin "b";'],
    ['@custom-variant dark (&:is(.dark *));', '@custom-variant dark (&:is(.dark));'],
    ['@import "a" source("x");', '@import "a" source("y");'],
  ])('sees the change from %j to %j', async (before, after) => {
    expect(await facts(after)).not.toEqual(await facts(before));
  });

  it.each([
    ['@source "../x";', "@source '../x';"],
    ['@plugin "a";\n.a { x: y }', "@plugin 'a';\n.a {\n  x: y;\n}"],
  ])('hashes %j like %j', async (before, after) => {
    expect(await facts(after)).toEqual(await facts(before));
  });

  it('gives a rule the same hash whatever else the file holds', async () => {
    const rule = '.a { x: url(img/a.png) url(#add) }';
    const other = async (text: string) =>
      (await parse(text)).entities.find((e) => e.name === '.a')?.contentHash;

    expect(await other(`${rule}\n.b { y: url(./b.png) }`)).toBe(await other(rule));
    expect(await other(`${rule}\n@source "x";`)).toBe(await other(rule));
  });
});

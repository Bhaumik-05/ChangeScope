import { EntitySchema } from '@cs/contracts';
import { describe, expect, it } from 'vitest';
import { parseSources } from '../../src/index.ts';

async function parse(text: string, path = 'a.css') {
  const result = await parseSources({
    commitSha: 'a'.repeat(40),
    packages: [],
    files: [{ path, package: '.', layer: 'client', fileType: 'css', text }],
  });
  for (const entity of result.entities) EntitySchema.parse(entity);
  return result;
}

async function hashes(text: string): Promise<Record<string, string>> {
  const { entities, limitations } = await parse(text);
  expect(limitations, text).toEqual([]);
  return Object.fromEntries(entities.map((e) => [`${e.kind} ${e.qualifiedName}`, e.contentHash]));
}

/** The entities whose hash differs between two versions, or that only one version has. */
async function changed(before: string, after: string): Promise<string[]> {
  const [a, b] = [await hashes(before), await hashes(after)];
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]).sort();
}

const sheet = `@import 'reset.css';
@font-face { font-family: 'X'; src: url(x.woff); }
.banner { color: red; }
.a .b { margin: 0; }
#total { content: 'x'; }
body,  html { margin: 0; }
.card:hover { top: 1px; }
@media (max-width: 10px) {
  .card { top: 2px; }
}
@keyframes spin { from { top: 0; } }
`;

describe('selectors and style rules (AC11, AC4, AC6)', () => {
  it('makes one selector for each class and ID, and a style rule for a rule with neither', async () => {
    const { entities, limitations } = await parse(sheet);

    expect(limitations).toEqual([]);
    const found = entities
      .filter((e) => e.kind !== 'file')
      .sort((a, b) => a.range.startLine - b.range.startLine || (a.name < b.name ? -1 : 1));
    expect(found.map((e) => [e.kind, e.name, e.details, e.range])).toEqual(
      (
        [
          ['selector', '.banner', 3, 24],
          ['selector', '.a', 4, 21],
          ['selector', '.b', 4, 21],
          ['selector', '#total', 5, 25],
          ['style-rule', 'body, html', 6, 27],
          ['selector', '.card', 7, 26],
        ] as const
      ).map(([kind, name, line, end]) => [
        kind,
        name,
        { type: 'style', selector: name },
        { startLine: line, startColumn: 1, endLine: line, endColumn: end },
      ]),
    );
    expect(found.every((e) => e.qualifiedName === e.name && !e.exported)).toBe(true);
    expect(found[0]?.key).toBe('.|a.css|selector|.banner');
  });

  it.each([
    ['a declaration', 'color: red', 'color: blue', ['selector .banner']],
    [
      'a rule with two classes',
      '.b { margin: 0',
      '.b { margin: 1px',
      ['selector .a', 'selector .b'],
    ],
    ['the first rule of a class', 'top: 1px', 'top: 9px', ['selector .card']],
    ['the second rule of a class', 'top: 2px', 'top: 3px', ['selector .card']],
    ['a media condition', 'max-width: 10px', 'max-width: 20px', ['selector .card']],
    [
      'a rule without class or ID',
      'html { margin: 0',
      'html { margin: 1px',
      ['style-rule body, html'],
    ],
    ['an @font-face rule', "font-family: 'X'", "font-family: 'Y'", ['file a.css']],
    ['an @keyframes rule', 'from { top: 0', 'from { top: 5px', ['file a.css']],
    ['an import', 'reset.css', 'base.css', ['file a.css']],
    ['a descendant selector', '.a .b', '.a.b', ['selector .a', 'selector .b']],
  ])('gives an edit to %s to the right entities', async (_name, from, to, expected) => {
    expect(sheet).toContain(from);
    expect(await changed(sheet, sheet.replace(from, to))).toEqual(expected);
  });

  it('leaves the file alone when a rule is added, also inside @media', async () => {
    const outside = sheet.replace('.banner', '.new { top: 0; }\n.banner');
    const inside = sheet.replace('  .card', '  .new { top: 0; }\n  .card');

    expect(await changed(sheet, outside)).toEqual(['selector .new']);
    expect(await changed(sheet, inside)).toEqual(['selector .new']);
  });

  it('ignores layout, comments, quotes and semicolons (AC9)', async () => {
    const other = `@import "reset.css";
@font-face{font-family:"X";src:url(x.woff)}
/* A comment. */
.banner{
  color :  red
}
.a
  .b { margin: 0 }
#total { content: "x" }
body,
html { margin: 0 }
.card:hover{top:1px}
@media (max-width:10px){.card{top:2px}}
@keyframes spin{from{top:0}}
`;

    expect(await hashes(other)).toEqual(await hashes(sheet));
    expect(await hashes(sheet.replaceAll('\n', '\r\n'))).toEqual(await hashes(sheet));
  });

  it('takes a nested rule as part of the rule around it', async () => {
    const nested =
      '.a { color: red; &:hover { top: 0; } .b { top: 1px; } }\nbody { p { top: 0; } }\n';

    expect(Object.keys(await hashes(nested)).sort()).toEqual([
      'file a.css',
      'selector .a',
      'selector .b',
      'style-rule body',
    ]);
    expect(await changed(nested, nested.replace('&:hover { top: 0', '&:hover { top: 5px'))).toEqual(
      ['selector .a'],
    );
    expect(await changed(nested, nested.replace('top: 1px', 'top: 2px'))).toEqual([
      'selector .a',
      'selector .b',
    ]);
  });

  it('numbers two style rules with one selector', async () => {
    const { entities } = await parse('body { top: 0; }\n@media print { body { top: 1px; } }\n');

    expect(entities.filter((e) => e.kind === 'style-rule').map((e) => e.key)).toEqual([
      '.|a.css|style-rule|body',
      '.|a.css|style-rule|body#2',
    ]);
  });

  it('reads rules inside other at-rules', async () => {
    const layered =
      '@layer base {\n  .a { top: 0; }\n}\n@supports (display: grid) { .b { top: 0; } }\n';

    expect(Object.keys(await hashes(layered)).sort()).toEqual([
      'file a.css',
      'selector .a',
      'selector .b',
    ]);
    expect(await changed(layered, layered.replace('@layer base', '@layer theme'))).toEqual([
      'selector .a',
    ]);
  });

  it('leaves out a rule with a syntax error', async () => {
    const { entities, limitations } = await parse('.a { color: red; }\n.b { color: ; }\n.c {}\n');

    expect(entities.map((e) => e.name)).toEqual(['a.css', '.a', '.c']);
    expect(limitations.map((l) => [l.code, l.range?.startLine])).toEqual([['PARSE_ERROR', 2]]);
  });
});

describe('imports', () => {
  it('records each @import with its specifier and range', async () => {
    const { files } = await parse(
      '@import \'a.css\';\n@import url("b.css") screen;\n@import url(c.css);\n',
    );

    expect(files[0]?.imports).toEqual([
      {
        specifier: 'a.css',
        names: [],
        range: { startLine: 1, startColumn: 1, endLine: 1, endColumn: 16 },
      },
      {
        specifier: 'b.css',
        names: [],
        range: { startLine: 2, startColumn: 1, endLine: 2, endColumn: 28 },
      },
      {
        specifier: 'c.css',
        names: [],
        range: { startLine: 3, startColumn: 1, endLine: 3, endColumn: 19 },
      },
    ]);
  });
});

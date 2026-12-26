import { describe, expect, it } from 'vitest';
import { parseSources } from '../../src/index.ts';

/** Key and hash of every entity, the file included. */
async function facts(path: string, text: string) {
  const { entities, limitations } = await parseSources({
    commitSha: 'a'.repeat(40),
    packages: [],
    files: [
      {
        path,
        package: '.',
        layer: 'unclassified' as const,
        fileType: path.split('.').pop() ?? '',
        text: `${text}\n`,
      },
    ],
  });
  expect(limitations).toEqual([]);
  return entities.map((e) => `${e.key} ${e.contentHash}`).sort();
}

describe('number and colour spelling (AC9)', () => {
  it.each([
    ['.a { x: .5s }', '.a { x: 0.5s }'],
    ['.a { x: 1.50 }', '.a { x: 1.5 }'],
    ['.a { x: 10.0px }', '.a { x: 10px }'],
    ['.a { x: -0.50em }', '.a { x: -.5em }'],
    ['.a { x: 10PX }', '.a { x: 10px }'],
    ['.a { x: rgba(0,0,0,.10) }', '.a { x: rgba(0,0,0,0.1) }'],
    ['@media (min-width: 10.0PX) { .a { x: 1 } }', '@media (min-width: 10px) { .a { x: 1 } }'],
    ['.a { color: #FFF }', '.a { color: #fff }'],
    ['.a { border: 1px solid #AbCdEf }', '.a { border: 1px solid #abcdef }'],
    ['.a { x: var(--c, #FFFF) }', '.a { x: var(--c, #ffff) }'],
    ['a { x: linear-gradient(#FFF, #000000AA) }', 'a { x: linear-gradient(#fff, #000000aa) }'],
  ])('CSS: %j is %j', async (a, b) => {
    expect(await facts('a.css', a)).toEqual(await facts('a.css', b));
  });

  it.each([
    ['a.js', 'const a = .5;', 'const a = 0.5;'],
    ['a.js', 'const a = 1.50;', 'const a = 1.5;'],
    ['a.js', 'const a = 5.0;', 'const a = 5;'],
    ['a.js', 'const a = 5.;', 'const a = 5;'],
    ['a.js', 'const a = 0XFF;', 'const a = 0xff;'],
    ['a.js', 'const a = 1E+05;', 'const a = 1e5;'],
    ['a.js', 'const a = 0XFFn;', 'const a = 0xffn;'],
    ['a.js', 'function f(t) { return t * .150; }', 'function f(t) { return t * 0.15; }'],
    ['a.js', 'const a = { 1.0: b };', 'const a = { 1: b };'],
    [
      'a.jsx',
      'const A = () => <p style={{ opacity: .5 }} />;',
      'const A = () => <p style={{ opacity: 0.5 }} />;',
    ],
    ['a.ts', 'type T = .50;', 'type T = 0.5;'],
  ])('%s: %j is %j', async (path, a, b) => {
    expect(await facts(path, a)).toEqual(await facts(path, b));
  });

  it.each([
    ['a.js', 'const a = 1.5;', 'const a = 15;'],
    ['a.js', 'const a = 10;', 'const a = 1;'],
    ['a.js', 'const a = 100.0;', 'const a = 1;'],
    ['a.js', 'const a = 0.05;', 'const a = 0.5;'],
    ['a.js', 'const a = 1e10;', 'const a = 1e1;'],
    ['a.js', 'const a = 1n;', 'const a = 1;'],
    ['a.js', 'const a = 0x10;', 'const a = 10;'],
    ['a.js', "const a = '#FFF';", "const a = '#fff';"],
    ['a.js', "const a = '.50';", "const a = '0.5';"],
    ['a.js', "const a = { '1.0': b };", 'const a = { 1.0: b };'],
    ['a.css', '.a { x: 1.5 }', '.a { x: 15 }'],
    ['a.css', '.a { x: 10px }', '.a { x: 1px }'],
    ['a.css', '.a { x: 10px }', '.a { x: 10pt }'],
    ['a.css', '.a { color: #FFF }', '.a { color: #ffe }'],
    ['a.css', '.a { content: "#FFF" }', '.a { content: "#fff" }'],
    ['a.css', '.a { content: ".50" }', '.a { content: "0.5" }'],
  ])('%s: %j is not %j', async (path, a, b) => {
    expect(await facts(path, a)).not.toEqual(await facts(path, b));
  });

  it.each([
    '#Add { x: y }',
    'a #Add:hover { x: y }',
    '.a:not(#Add) { x: y }',
    '.a { & #Add { x: y } }',
    '.a { #Add { x: y } }',
    '@supports selector(#Add) { .a { x: y } }',
    '.a { filter: url(#Add) }',
    '.a { filter: URL( #Add ) }',
    '.a { background: element(#Add) }',
    '.a { background: -moz-element(#Add) }',
    'a[href="#Add"] { x: y }',
    'a[data-x=Add] { x: y }',
    '.x :global(#Add) { x: y }',
    '.x :deep(#Add) { x: y }',
    '.x:deep(#Add) { x: y }',
    ':global(#Add) .y { x: y }',
    '.x::slotted(#Add) { x: y }',
    '.a { div:deep(#Add) { x: y } }',
    '.a { a:hover #Add { x: y } }',
    '.a { x: src(#Add) }',
  ])('keeps the case of an ID in %j', async (text) => {
    expect(await facts('a.css', text)).not.toEqual(
      await facts('a.css', text.replace('Add', 'add')),
    );
  });
});

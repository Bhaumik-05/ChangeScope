import { describe, expect, it } from 'vitest';
import { parseSources } from '../../src/index.ts';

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
        text: `${text}\n`,
      },
    ],
  });
}

const facts = async (path: string, text: string) =>
  (await parse(path, text)).entities.map((e) => `${e.key} ${e.contentHash}`).sort();

const names = async (path: string, text: string) => {
  const { entities, limitations } = await parse(path, text);
  expect(limitations).toEqual([]);
  return entities.filter((e) => e.kind !== 'file').map((e) => e.name);
};

describe('a `&` in a quoted JSX attribute (AC4)', () => {
  const nav = (attribute: string) =>
    `export default function Nav() {\n  return <a ${attribute} />;\n}`;

  it.each(['a.js', 'a.jsx', 'a.tsx'])('keeps the component in %s', async (path) => {
    for (const attribute of [
      'href="?a=1&b=2"',
      "href='mailto:a@b.co?subject=Hi&body=Yo'",
      'title="Q&A"',
      'src="https://x.com/p?v=4&auto=format&w=800" alt="R&D"',
    ]) {
      expect(await names(path, nav(attribute))).toEqual(['Nav']);
    }
  });

  it.each([
    ['href="?a=1&b=2"', 'href="?a=1xb=2"'],
    ['href="?a=1&b=2"', 'href="?a=1|b=2"'],
    ['href="?a=1&b=2"', 'href="?a=1&b=3"'],
  ])('sees the change from %s to %s', async (before, after) => {
    expect(await facts('a.jsx', nav(after))).not.toEqual(await facts('a.jsx', nav(before)));
  });

  it('hashes the two quotes alike', async () => {
    expect(await facts('a.jsx', nav("href='?a=1&b=2'"))).toEqual(
      await facts('a.jsx', nav('href="?a=1&b=2"')),
    );
  });
});

describe('CSS nesting with `&` after another selector (AC11)', () => {
  it.each([
    '.dark &:hover',
    '.dark & .b',
    '.dark &.on',
    'html.dark &::after',
    '.b &:not(.c)',
    ':hover &',
    '.b > &',
    '.b &',
  ])('keeps the rules of %j', async (selector) => {
    const found = await names('a.css', `.a { c: d; ${selector} { x: y } }\n.z { x: y }`);

    expect(found).toEqual(expect.arrayContaining(['.a', '.z']));
  });

  it.each([
    ['.a { .dark &:hover { x: y } }', '.a { .dark :hover { x: y } }'],
    ['.a { .dark & .b { x: y } }', '.a { .dark a .b { x: y } }'],
    ['.a { .dark &.on { x: y } }', '.a { .dark .on { x: y } }'],
  ])('sees the change from %j to %j', async (before, after) => {
    expect(await facts('a.css', after)).not.toEqual(await facts('a.css', before));
  });
});

describe('Tailwind (AC11)', () => {
  it.each([
    '@theme {\n  --color-*: initial;\n}',
    '@theme {\n  --*: initial;\n}',
    '@theme inline { --font-*: initial; }',
  ])('reads %j', async (theme) => {
    expect(await names('a.css', `${theme}\n.b { x: y }`)).toEqual(['.b']);
  });

  it.each([
    'data-[state=open]:block',
    '[&:hover]:underline',
    '[&>li]:mt-2',
    '[&_a]:underline',
    'dark:[&_p]:text-white',
    'aria-[current=page]:font-bold',
    'supports-[display:grid]:grid',
    'group-data-[x=y]:hidden',
    'min-[900px]:flex',
    'has-[>img]:p-0',
    '*:p-2',
    '**:p-2',
    'bg-red-500!',
    'max-sm:hidden @container',
    "before:content-['*']",
  ])('keeps the rule that applies %j', async (applied) => {
    expect(await names('a.css', `.a { @apply ${applied}; }\n.b { x: y }`)).toEqual(
      expect.arrayContaining(['.a', '.b']),
    );
  });

  it.each([
    ['.a { @apply [&>li]:mt-2; }', '.a { @apply [&>li]:mt-3; }'],
    ['.a { @apply p-1 m-2; }', '.a { @apply p-1 m-2 underline; }'],
    ['@theme { --color-*: initial; }', '@theme { --font-*: initial; }'],
    ['@theme { --color-*: initial; }', '@theme { --color-a: initial; }'],
  ])('sees the change from %j to %j', async (before, after) => {
    expect(await facts('a.css', after)).not.toEqual(await facts('a.css', before));
  });

  it('keeps the hash of an applied list that is wrapped', async () => {
    expect(await facts('a.css', '.a {\n  @apply p-1\n    m-2;\n}')).toEqual(
      await facts('a.css', '.a { @apply p-1 m-2; }'),
    );
  });
});

describe('what the spec no longer lists as a limitation', () => {
  it.each([
    '@import "a.css" layer(base);',
    '@import url(https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap);',
    '@import url(https://fonts.googleapis.com/css?family=Roboto:400,700&display=swap);',
    '@import url(~bootstrap/dist/css/bootstrap.css);',
  ])('reads %j', async (statement) => {
    expect(await names('a.css', `${statement}\n.b { x: y }`)).toEqual(['.b']);
  });
});

describe('`@apply` without its `;` (AC9, AC11)', () => {
  it.each([
    '.a { @apply p-1 }',
    '.a{@apply p-1}',
    '.a {\n  color: red;\n  @apply p-4\n}',
    '.a { @apply [&>li]:mt-2 }',
    '.a { @apply p-1 !important }',
    '@media (min-width: 1px) { .a { @apply dark:text-white } }',
    '@layer components { .a { @apply p-1 } }',
  ])('keeps the rule in %j', async (text) => {
    expect(await names('a.css', `${text}\n.b { x: y }`)).toEqual(
      expect.arrayContaining(['.a', '.b']),
    );
  });

  it('hashes it like the same list with its `;`', async () => {
    expect(await facts('a.css', '.a { @apply p-1 m-2 }')).toEqual(
      await facts('a.css', '.a {\n  @apply p-1 m-2;\n}'),
    );
  });

  it.each([
    ['.a { @apply mt-2 }', '.a { @apply mt-3 }'],
    ['.a{@apply mt-2}', '.a{@apply mt-3}'],
    ['.a { @apply p-1 }', '.a { @apply p-1 underline }'],
  ])('sees the change from %j to %j', async (before, after) => {
    expect(await facts('a.css', after)).not.toEqual(await facts('a.css', before));
  });
});

describe('quotes inside what the parser does not read (AC9)', () => {
  it.each([
    [`.a { @apply before:content-['"']; }`, `.a { @apply before:content-["'"]; }`],
    ['@source "a  b";', '@source "a b";'],
  ])('sees the change from %j to %j', async (before, after) => {
    expect(await facts('a.css', after)).not.toEqual(await facts('a.css', before));
  });

  it('still hashes the two quotes alike', async () => {
    expect(await facts('a.css', ".a { @apply before:content-['x']; }")).toEqual(
      await facts('a.css', '.a { @apply before:content-["x"]; }'),
    );
  });
});

describe('`&` and the class before it (AC11)', () => {
  it.each(['.dark &', '.dark > &', '.dark>&', '.dark\n&'])(
    'keeps the class in %j',
    async (selector) => {
      const found = await names('a.css', `.card {\n  ${selector} { color: red }\n}`);

      expect(found.sort()).toEqual(['.card', '.dark']);
    },
  );

  // A known limitation: it is rejected, and no name is made up from it.
  it.each(['.dark&', '.dark&:hover', '.dark&.on'])(
    'reports %j and names no class that the file does not have',
    async (selector) => {
      const { entities, limitations } = await parse(
        'a.css',
        `.card {\n  ${selector} { color: red }\n}`,
      );

      expect(limitations.map((l) => l.code)).toContain('PARSE_ERROR');
      expect(entities.map((e) => e.name)).not.toContain('.darka');
    },
  );
});

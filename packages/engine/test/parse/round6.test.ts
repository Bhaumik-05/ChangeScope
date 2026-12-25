import { describe, expect, it } from 'vitest';
import { parseSources } from '../../src/index.ts';

// One test for each failure that the sixth verification of F03 found. Expected results are worked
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

const hashes = async (path: string, text: string) =>
  (await parse(path, text)).entities.map((e) => `${e.key} ${e.contentHash}`).sort();

describe('an unquoted @import url(…) (AC13)', () => {
  it.each(['https://fonts.googleapis.com/css?family=Roboto:400,700', 'a,b.css'])(
    'keeps the whole address %s',
    async (address) => {
      const { files, limitations } = await parse('a.css', `@import url(${address}) screen;\n`);

      expect(files[0]?.imports.map((i) => i.specifier)).toEqual([address]);
      expect(limitations).toEqual([]);
    },
  );

  it('keeps a `;` in the address', async () => {
    const address = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;700';
    const { files } = await parse('a.css', `@import url(${address});\n`);

    expect(files[0]?.imports.map((i) => i.specifier)).toEqual([address]);
  });

  it.each(['url("a.css")', "url( 'a.css' )", 'url(a.css)', '"a.css"'])('reads %s', async (form) => {
    const { files } = await parse('a.css', `@import ${form};\n`);

    expect(files[0]?.imports.map((i) => i.specifier)).toEqual(['a.css']);
  });
});

describe('an extra semicolon in a CSS rule (AC9)', () => {
  it.each([
    ['.a { m: 0;; }', '.a { m: 0; }'],
    ['.a {\n  m: 0;\n  ;\n}', '.a {\n  m: 0;\n}'],
    ['.a {; m: 0; }', '.a { m: 0; }'],
    ['@media print { .a { m: 0;; } }', '@media print { .a { m: 0; } }'],
  ])('is no error and changes no hash: %j', async (doubled, plain) => {
    expect((await parse('a.css', `${doubled}\n`)).limitations).toEqual([]);
    expect(await hashes('a.css', `${doubled}\n`)).toEqual(await hashes('a.css', `${plain}\n`));
  });

  it('leaves a `;` in a string alone', async () => {
    expect(await hashes('a.css', '.a { content: ";;"; m: 0;; }\n')).not.toEqual(
      await hashes('a.css', '.a { content: ";"; m: 0; }\n'),
    );
  });
});

describe('a #! line (AC9)', () => {
  it.each(['a.js', 'a.ts'])('hashes the same with CRLF in %s', async (path) => {
    const text = '#!/usr/bin/env node\nconst a = 1;\n';

    expect(await hashes(path, text.replaceAll('\n', '\r\n'))).toEqual(await hashes(path, text));
  });
});

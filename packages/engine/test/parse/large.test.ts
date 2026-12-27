import { describe, expect, it } from 'vitest';
import { parseSources } from '../../src/index.ts';

// Files under the 1 MB limit of SRS §5.1 that once overflowed the stack or took minutes. The time
// limit is generous: it fails on work that grows with the square of the size, not on a slow machine.
const limit = 30_000;

async function kinds(path: string, text: string) {
  expect(text.length).toBeLessThan(1_000_000);
  const { entities } = await parseSources({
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
  return entities.map((e) => e.kind);
}

describe('large and deeply nested files', () => {
  it.each([
    ['150,000 statements', 'a.js', 'a;\n'.repeat(150_000), ['file']],
    ['200,000 HTML elements', 'a.html', '<br>'.repeat(200_000), ['document']],
    [
      'deeply nested parentheses',
      'a.js',
      `const a = ${'('.repeat(20_000)}1${')'.repeat(20_000)};\n`,
      ['file', 'variable'],
    ],
    ['a long array', 'a.js', `const a = [${'1,'.repeat(100_000)}];\n`, ['file', 'variable']],
    [
      'a long list of strings',
      'a.js',
      `const a = [${"'x',".repeat(50_000)}];\n`,
      ['file', 'variable'],
    ],
    [
      'a long concatenation',
      'a.js',
      `const a = ${"'x'+".repeat(20_000)}'y';\n`,
      ['file', 'variable'],
    ],
    [
      'a long conditional in a component',
      'a.jsx',
      `function A(x) { return ${'x ? null : '.repeat(20_000)}<b />; }\n`,
      ['file', 'component'],
    ],
    [
      'a long chain after require(…)',
      'a.js',
      `const a = require('m')${'.a'.repeat(80_000)};\n`,
      ['file'],
    ],
    [
      'a long chain after await import(…)',
      'a.js',
      `const a = (await import('m'))${'.a'.repeat(80_000)};\n`,
      ['file'],
    ],
    ['spaces in an unclosed url(', 'a.css', `@import url(${' '.repeat(200_000)}x y);\n`, ['file']],
  ])(
    'parses %s',
    async (_name, path, text, expected) => {
      expect((await kinds(path, text)).sort()).toEqual(expected.sort());
    },
    limit,
  );
});

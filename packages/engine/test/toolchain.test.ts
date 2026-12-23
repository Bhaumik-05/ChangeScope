import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { Language, Parser } from 'web-tree-sitter';

// AC2: TypeScript is version 6 (7 removed the Compiler API), and web-tree-sitter parses one
// sample of each of the six file types with the .wasm files from the grammar packages.

const require = createRequire(import.meta.url);
const wasm = (pkg: string, file: string) =>
  join(dirname(require.resolve(`${pkg}/package.json`)), file);

const samples = [
  [
    '.ts',
    'tree-sitter-typescript',
    'tree-sitter-typescript.wasm',
    'export const n: number = 1;\n',
    'program',
  ],
  [
    '.tsx',
    'tree-sitter-typescript',
    'tree-sitter-tsx.wasm',
    'export const A = () => <div>{1}</div>;\n',
    'program',
  ],
  [
    '.js',
    'tree-sitter-javascript',
    'tree-sitter-javascript.wasm',
    'export function f(a) { return a; }\n',
    'program',
  ],
  [
    '.jsx',
    'tree-sitter-javascript',
    'tree-sitter-javascript.wasm',
    'export const A = () => <b>hi</b>;\n',
    'program',
  ],
  [
    '.html',
    'tree-sitter-html',
    'tree-sitter-html.wasm',
    '<!doctype html><html><body><p>hi</p></body></html>\n',
    'document',
  ],
  ['.css', 'tree-sitter-css', 'tree-sitter-css.wasm', '.a > .b { color: red; }\n', 'stylesheet'],
] as const;

describe('toolchain', () => {
  it('uses TypeScript 6', () => {
    const { version } = require('typescript/package.json') as { version: string };
    expect(version.split('.')[0]).toBe('6');
  });

  describe('web-tree-sitter', () => {
    beforeAll(async () => {
      await Parser.init();
    });

    it.each(samples)('parses a %s file', async (_ext, pkg, file, source, root) => {
      const parser = new Parser();
      parser.setLanguage(await Language.load(wasm(pkg, file)));
      const tree = parser.parse(source);
      expect(tree).not.toBeNull();
      expect(tree?.rootNode.type).toBe(root);
      expect(tree?.rootNode.hasError).toBe(false);
    });
  });
});

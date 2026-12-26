import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { Language, Parser } from 'web-tree-sitter';
import type { Grammar } from './types.ts';

const packages = createRequire(import.meta.url);

/** The package and the `.wasm` file of each grammar. */
const sources: Record<Grammar, [string, string]> = {
  javascript: ['tree-sitter-javascript', 'tree-sitter-javascript.wasm'],
  typescript: ['tree-sitter-typescript', 'tree-sitter-typescript.wasm'],
  tsx: ['tree-sitter-typescript', 'tree-sitter-tsx.wasm'],
  html: ['tree-sitter-html', 'tree-sitter-html.wasm'],
  css: ['tree-sitter-css', 'tree-sitter-css.wasm'],
};

export type Parsers = ReadonlyMap<Grammar, Parser>;

let loaded: Promise<Parsers> | undefined;

async function load(): Promise<Parsers> {
  await Parser.init();
  const parsers = new Map<Grammar, Parser>();
  for (const [grammar, [name, file]] of Object.entries(sources)) {
    const folder = dirname(packages.resolve(`${name}/package.json`));
    const parser = new Parser();
    parser.setLanguage(await Language.load(join(folder, file)));
    parsers.set(grammar as Grammar, parser);
  }
  return parsers;
}

/** One parser for each grammar, loaded once. */
export function loadParsers(): Promise<Parsers> {
  loaded ??= load();
  return loaded;
}

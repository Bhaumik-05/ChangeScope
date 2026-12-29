import { ChangeScopeError } from '@cs/contracts';
import type { Node } from 'web-tree-sitter';
import type { Parsers } from './grammars.ts';
import { blankComments, hiddenFromParser, parseRepaired } from './repair.ts';
import type { Grammar, ParseFile } from './types.ts';

/**
 * Parses a file, hands `use` the tree and the text that its offsets point into, and frees the tree.
 * Everything that reads a file's syntax starts here, so a second parse cannot differ from the first.
 */
export function withTree<T>(
  file: Pick<ParseFile, 'path' | 'text'>,
  grammar: Grammar,
  parsers: Parsers,
  use: (root: Node, text: string) => T,
): T {
  // The mark is not part of the text: columns and hashes are the same without it.
  const written = file.text.replace(/^\uFEFF/, '');
  const text = grammar === 'css' ? blankComments(written) : written;
  const parser = parsers.get(grammar);
  const copy = grammar === 'css' ? hiddenFromParser(text) : text;
  const tree = parser && parseRepaired(parser, copy, grammar);
  if (!tree) throw new ChangeScopeError('PARSE_FAILED', `${file.path} could not be parsed.`);
  try {
    return use(tree.rootNode, text);
  } finally {
    tree.delete();
  }
}

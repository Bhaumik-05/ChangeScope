import type { Node, Parser, Tree } from 'web-tree-sitter';
import { errorNodes } from './errors.ts';
import type { Grammar } from './types.ts';

/*
 * Some valid code that the grammars reject. The parser is given a copy in which only that character
 * or word is replaced by one of the same length, so every offset still points into the file. Hashes
 * and records read the file itself wherever a replaced character is.
 */

interface Repair {
  pattern: RegExp;
  /** A replacement that parses wherever the pattern is found, to see what is there. */
  probe: string;
  replacement: string;
  /** Whether the match is what the repair is for, given the node at it in the probe tree. */
  fits: (node: Node) => boolean;
}

/** A `&` that starts no reference such as `&amp;`, in JSX text. */
const jsxAmpersand: Repair = {
  pattern: /&(?!#?\w+;)/g,
  // `|` can stand wherever `&` is an operator, as in `&&` and `&=`, so the probe breaks no code.
  probe: '|',
  replacement: 'x',
  fits: (node) => node.type === 'jsx_text',
};

/** A keyword that the grammar does not take in this place; the statement means the same without. */
const keyword = (pattern: RegExp): Repair => ({
  pattern,
  probe: ' ',
  replacement: ' ',
  fits: (node) => node.type === 'export_statement',
});

const scriptRepairs: Repair[] = [
  keyword(/(?<=\bexport\s+)type(?=\s*\*)/g),
  keyword(/(?<=\bexport\s+default\s+)abstract(?=\s+class\b)/g),
];

/** `&` and `<` followed by a space are text in HTML. */
const htmlText: Repair = {
  pattern: /&(?=[\s&])|<(?=\s)/g,
  probe: 'x',
  replacement: 'x',
  fits: (node) => node.type === 'text',
};

/** A `;` in a CSS rule with nothing before it, as in `{ m: 0;; }`. */
const emptyDeclaration: Repair = {
  pattern: /(?<=[;{]\s*);/g,
  probe: ' ',
  replacement: ' ',
  // In a string or a comment it is part of that; in a block it is a declaration of nothing.
  fits: (node) => node.type === 'block',
};

const repairsOf: Record<Grammar, Repair[]> = {
  // The keywords are TypeScript, so in JavaScript they stay the errors they are.
  javascript: [jsxAmpersand],
  typescript: scriptRepairs,
  tsx: [jsxAmpersand, ...scriptRepairs],
  html: [htmlText],
  css: [emptyDeclaration],
};

interface Found {
  start: number;
  length: number;
  repair: Repair;
}

function replaced(text: string, found: readonly Found[], by: 'probe' | 'replacement'): string {
  let result = '';
  let end = 0;
  for (const { start, length, repair } of found) {
    result += text.slice(end, start) + repair[by].repeat(length);
    end = start + length;
  }
  return result + text.slice(end);
}

/** Parses a file, and again with the repairs where the first tree has errors. */
export function parseRepaired(parser: Parser, text: string, grammar: Grammar): Tree | null {
  const tree = parser.parse(text);
  if (!tree?.rootNode.hasError) return tree;

  const found = repairsOf[grammar]
    .flatMap((repair) =>
      [...text.matchAll(repair.pattern)].map((m) => ({
        start: m.index,
        length: m[0].length,
        repair,
      })),
    )
    .sort((a, b) => a.start - b.start);
  if (found.length === 0) return tree;

  const probe = parser.parse(replaced(text, found, 'probe'));
  if (!probe) return tree;
  const fitting = found.filter(({ start, repair }) => {
    const node = probe.rootNode.descendantForIndex(start, start + 1);
    return node !== null && repair.fits(node);
  });
  probe.delete();
  if (fitting.length === 0) return tree;

  const repaired = parser.parse(replaced(text, fitting, 'replacement'));
  if (repaired && errorNodes(repaired.rootNode).length < errorNodes(tree.rootNode).length) {
    tree.delete();
    return repaired;
  }
  repaired?.delete();
  return tree;
}

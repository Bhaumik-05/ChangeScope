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

/** Next to one of these, or to a space, a space in place of a comment changes nothing. */
const separates = /[\s{};,]/;

/**
 * A stylesheet with its comments written as spaces, so that every offset stays. The CSS grammar
 * misreads a comment that stands against the next token: it takes `.a /* c *\/.b` for `.a.b`.
 */
export function blankComments(text: string): string {
  let result = '';
  let copied = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '"' || c === "'") {
      for (i += 1; i < text.length && text[i] !== c && text[i] !== '\n'; i += 1) {
        if (text[i] === '\\') i += 1;
      }
    } else if (c === '(' && /url$/i.test(text.slice(Math.max(i - 3, 0), i))) {
      // In an address that is not quoted, `/*` is part of the address.
      let start = i + 1;
      while (/\s/.test(text[start] ?? '')) start += 1;
      if (text[start] === '"' || text[start] === "'") continue;
      const close = text.indexOf(')', start);
      if (close < 0) break;
      i = close;
    } else if (c === '/' && text[i + 1] === '*') {
      const close = text.indexOf('*/', i + 2);
      if (close < 0) break;
      const end = close + 2;
      if (separates.test(text[i - 1] ?? ' ') || separates.test(text[end] ?? ' ')) {
        result += text.slice(copied, i) + text.slice(i, end).replace(/[^\r\n]/g, ' ');
        copied = end;
      }
      i = end - 1;
    }
  }
  return result + text.slice(copied);
}

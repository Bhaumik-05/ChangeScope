import { createHash } from 'node:crypto';
import type { Node } from 'web-tree-sitter';
import {
  isJsxText,
  isNoise,
  optionalChains,
  renderedText,
  simplified,
  stringToken,
  type Token,
  token,
  writtenSpaces,
} from './normalize.ts';
import { dimensionSpelling, isHexColour, numberSpelling, takesAnId } from './spelling.ts';
import { pushReversed } from './stack.ts';

/** What holds a whole file: an empty one is hashed like one whose every declaration is left out. */
const wholeFiles = new Set(['program', 'stylesheet']);

const declarationStatements = new Set(['lexical_declaration', 'variable_declaration']);

/**
 * Whether a node is left out: it is an entity of its own, or a statement whose every declarator
 * is one, of which only `const` or `export const` would remain.
 */
function isExcluded(node: Node, excluded: ReadonlySet<number>): boolean {
  if (excluded.has(node.id)) return true;
  if (node.type === 'export_statement' || node.type === 'ambient_declaration') {
    // `export declare const` has two statements around its declarators.
    return node.namedChildren.some(
      (c) =>
        (declarationStatements.has(c.type) || c.type === 'ambient_declaration') &&
        isExcluded(c, excluded),
    );
  }
  if (!declarationStatements.has(node.type)) return false;
  const declarators = node.namedChildren.filter((c) => c.type === 'variable_declarator');
  return declarators.every((c) => excluded.has(c.id));
}

/**
 * The children of a node in the normalized tree. Some grammars leave text in no node, such as the
 * digits of a CSS `10px`, so the text between two children is a token too.
 */
function partsOf(node: Node, source: string, excluded: ReadonlySet<number>): (Node | Token)[] {
  const parts: (Node | Token)[] = [];
  const children = node.children;
  let end = node.startIndex;
  const gap = (upTo: number) => {
    const text = source.slice(end, upTo).trim();
    // A semicolon that was blanked so that the file could be parsed says nothing.
    if (!/^[;\s]*$/.test(text)) parts.push(token('text', text));
  };
  /** Where a run of JSX text started, while inside one. */
  let textStart: number | undefined;
  /** The text as rendered so far: a comment between two runs does not separate them. */
  let rendered = '';
  const addText = () => {
    if (rendered !== '') parts.push(token('jsx_text', rendered));
    rendered = '';
  };

  for (const [i, child] of children.entries()) {
    if (isJsxText(child)) {
      if (textStart === undefined) {
        gap(child.startIndex);
        textStart = child.startIndex;
      }
      end = child.endIndex;
      const next = children[i + 1];
      if (next && isJsxText(next)) continue;
      rendered += renderedText(source.slice(textStart, end));
      textStart = undefined;
      continue;
    }
    gap(child.startIndex);
    end = child.endIndex;
    const spaces = writtenSpaces(child, node);
    if (spaces !== undefined) {
      rendered += spaces;
      continue;
    }
    if (isExcluded(child, excluded) || isNoise(node, children, i)) continue;
    addText();
    parts.push(child);
  }
  addText();
  gap(node.endIndex);
  return parts;
}

/** A string, or a run of space outside one. */
const stringOrSpace = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\s+/g;

/**
 * Text that was hidden from the parser, with its space and quotes written one way. What is inside a
 * string stays, and so does the quote of a string that holds the other one.
 */
function hiddenSpelling(text: string): string {
  return text.replace(stringOrSpace, (part) => {
    if (part.startsWith("'")) return part.includes('"') ? part : `"${part.slice(1, -1)}"`;
    return part.startsWith('"') ? part : ' ';
  });
}

/** A leaf of the tree; a number is written one way. */
function leafToken(node: Node, written: string): Token {
  if (node.type === 'number') return token('number', numberSpelling(written));
  // Without a unit, a CSS number is a leaf; with one it has the unit as a child.
  if (node.type === 'integer_value' || node.type === 'float_value') {
    return token('number', dimensionSpelling(written));
  }
  return token(node.type, written);
}

/**
 * SHA-256 over the normalized syntax tree of the given nodes. The `excluded` nodes inside them are
 * left out, which is how an entity covers its own tokens only. With no node, the hash is that of no
 * tokens.
 */
export function contentHash(
  roots: readonly Node[] = [],
  source = '',
  excluded: ReadonlySet<number> = new Set(),
): string {
  const hash = createHash('sha256');
  const hasChain = optionalChains(roots);
  // No root needs its parent: a declaration or a rule is written the same way wherever it is, and
  // asking for one is slow in a deep tree.
  // `#FFF` is a colour in the value of a declaration, and an ID in a selector and in `url()`.
  const pending: (Token | { node: Node; parent: Node | null; colours?: boolean })[] = roots
    .map((node) => ({ node, parent: null }))
    .reverse();

  for (let item = pending.pop(); item !== undefined; item = pending.pop()) {
    if (typeof item === 'string') {
      hash.update(item);
      continue;
    }
    const node = simplified(item.node, item.parent, hasChain);
    if (node.type === 'string' || node.type === 'string_value') {
      // A string is never simplified from another node, so the parent is still its own.
      // Read from the file, as for a leaf.
      const written = source.slice(node.startIndex, node.endIndex);
      hash.update(stringToken(written, node, item.parent));
    } else if (node.type === 'plain_value' && item.parent?.type === 'attribute_selector') {
      hash.update(token('string', node.text));
    } else if (node.childCount === 0 && !wholeFiles.has(node.type)) {
      // Read from the file: the parser may have been given a copy with characters replaced.
      const written = source.slice(node.startIndex, node.endIndex);
      hash.update(
        written === node.text
          ? leafToken(node, written)
          : // In what was hidden from the parser, the choice of quote still changes nothing.
            token(node.type, hiddenSpelling(written)),
      );
    } else if (node.type === 'integer_value' || node.type === 'float_value') {
      hash.update(token('number', dimensionSpelling(node.text)));
    } else if (node.type === 'color_value' && item.colours && isHexColour(node.text)) {
      hash.update(token('color', node.text.toLowerCase()));
    } else {
      hash.update(`${node.type}(`);
      pending.push(')');
      const parts = partsOf(node, source, excluded);
      const called = node.type === 'call_expression' ? node.firstChild : null;
      const colours =
        (item.colours || node.type === 'declaration') &&
        !(called?.type === 'function_name' && takesAnId(called.text));
      pushReversed(
        pending,
        parts.map((part) =>
          typeof part === 'string' ? part : { node: part, parent: node, colours },
        ),
      );
    }
  }
  return hash.digest('hex');
}

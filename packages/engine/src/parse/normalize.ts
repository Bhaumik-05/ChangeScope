import type { Node } from 'web-tree-sitter';
import { isComment } from './names.ts';

/*
 * The rules that make two ways of writing the same code give the same hash (FR-10). The structure
 * of the tree stays, so parentheses and semicolons can be left out without joining what they kept
 * apart.
 */

/** Text in the normalized tree that stands for itself, in place of nodes of the source. */
export type Token = string;

export const token = (type: string, text: string): Token =>
  `${type} ${JSON.stringify(text.replaceAll('\r\n', '\n').replace(/\r$/, ''))};`;

const notComments = (node: Node) => node.namedChildren.filter((c) => !isComment(c));

/** Whether there is a `?.` inside a node. */
export type HasChain = (node: Node) => boolean;

/**
 * Finds every `?.` under the roots once: searching below each pair of parentheses in turn would
 * take the square of the time for nested ones.
 */
export function optionalChains(roots: readonly Node[]): HasChain {
  // Searched only when asked: most trees have no parentheses, and the roots can be large.
  let found: number[] | undefined;
  return (node) => {
    found ??= roots
      .flatMap((root) => root.descendantsOfType('optional_chain'))
      .map((chain) => chain?.startIndex ?? 0)
      .sort((a, b) => a - b);
    const starts = found;
    let low = 0;
    let high = starts.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if ((starts[middle] ?? 0) < node.startIndex) low = middle + 1;
      else high = middle;
    }
    return (starts[low] ?? node.endIndex) < node.endIndex;
  };
}

/**
 * The node that stands for this one: parentheses and a lone leading `|` or `&` add nothing. The
 * parent is passed along because asking a node for it is slow in a large tree.
 */
export function simplified(node: Node, parent: Node | null, hasChain: HasChain): Node {
  let current = node;
  for (;;) {
    const inner = simplerOnce(current, parent, hasChain);
    if (!inner) return current;
    current = inner;
  }
}

/** What reads on from its first child, as `.c` does in `a.c`. */
const readsOn = new Set([
  'member_expression',
  'subscript_expression',
  'call_expression',
  'non_null_expression',
]);

function simplerOnce(node: Node, parent: Node | null, hasChain: HasChain): Node | undefined {
  const inside = notComments(node);
  const [only] = inside;
  if (inside.length !== 1 || !only) return undefined;
  // `('use strict')` is an expression; without the parentheses it is a directive.
  if (parent?.type === 'expression_statement' && only.type === 'string') return undefined;
  switch (node.type) {
    case 'parenthesized_expression':
    case 'parenthesized_type':
      // `(a?.b).c` ends the optional chain, so these parentheses have a meaning. Those of an index,
      // as in `c[(a?.b)]`, do not: only what starts its parent is read on from.
      return parent &&
        readsOn.has(parent.type) &&
        parent.startIndex === node.startIndex &&
        hasChain(node)
        ? undefined
        : only;
    case 'union_type':
    case 'intersection_type':
      return only;
    case 'formal_parameters': {
      // `(x) => x` is `x => x`.
      if (parent?.type !== 'arrow_function') return undefined;
      if (only.type === 'identifier') return only;
      const bare = only.type === 'required_parameter' && only.childCount === 1;
      return bare && only.firstChild?.type === 'identifier' ? only.firstChild : undefined;
    }
    default:
      return undefined;
  }
}

/** Lists whose commas only separate items. Elsewhere a comma can mean something. */
const separatorsOnly = new Set([
  'object',
  'object_pattern',
  'object_type',
  'interface_body',
  'enum_body',
  'class_body',
  'lexical_declaration',
  'variable_declaration',
]);
const closers = new Set([')', ']', '}', '>']);
const blocks = new Set(['program', 'statement_block', 'switch_case', 'switch_default']);

/** Whether a child of `parent` says nothing: a comment, a semicolon or a removable comma. */
export function isNoise(parent: Node, children: readonly Node[], index: number): boolean {
  const child = children[index];
  if (!child) return true;
  if (isComment(child) || child.type === ';') return true;
  if (child.type === 'empty_statement') return blocks.has(parent.type);
  if (child.type === 'arguments') {
    return parent.type === 'new_expression' && notComments(child).length === 0;
  }
  if (child.type === 'jsx_expression') {
    return child.namedChildCount > 0 && notComments(child).length === 0;
  }
  if (child.type !== ',') return false;
  if (separatorsOnly.has(parent.type)) return true;
  // A trailing comma, unless it makes a hole in an array.
  const beside = (step: 1 | -1) => {
    let i = index + step;
    for (let c = children[i]; c && isComment(c); c = children[i]) i += step;
    return children[i]?.type ?? '';
  };
  const previous = beside(-1);
  return closers.has(beside(1)) && previous !== ',' && previous !== '[';
}

const keyOwners = new Set([
  'pair',
  'pair_pattern',
  'method_definition',
  'method_signature',
  'property_signature',
  'public_field_definition',
  'field_definition',
  'enum_assignment',
  'enum_body',
]);
const identifier = /^[$_\p{ID_Start}](?:\p{ID_Continue}|\$|\u200C|\u200D)*$/u;

/** A number that is the key its own digits spell; `1.0` or `0x1` spell another. */
const plainNumber = /^(0|[1-9]\d{0,14})$/;

/** A string without its quotes; a key that does not need them is written without them. */
export function stringToken(text: string, node: Node, parent: Node | null): Token {
  const written = text.slice(1, -1);
  // A JSX attribute has no escapes: its backslashes are part of the value.
  const content =
    parent?.type === 'jsx_attribute'
      ? written
      : written.replace(/\\(.)/gsu, (pair, c: string) => (c === '"' || c === "'" ? c : pair));
  const isKey =
    parent !== null &&
    keyOwners.has(parent.type) &&
    ['key', 'name', 'property'].some((field) => parent.childForFieldName(field)?.id === node.id);
  if (isKey && plainNumber.test(content)) return token('number', content);
  return isKey && identifier.test(content)
    ? token('property_identifier', content)
    : token('string', content);
}

export const isJsxText = (node: Node) =>
  node.type === 'jsx_text' || node.type === 'html_character_reference';

/**
 * The spaces that a `{" "}` stands for among the children of an element; formatters write it where
 * they break a line at a space. Nothing for any other node.
 */
export function writtenSpaces(node: Node, parent: Node): string | undefined {
  // In an attribute, `title={" "}` is a value, not text.
  if (node.type !== 'jsx_expression' || parent.type !== 'jsx_element') return undefined;
  const [only, ...others] = notComments(node);
  if (only?.type !== 'string' || others.length > 0) return undefined;
  const content = only.text.slice(1, -1);
  return /^ +$/.test(content) ? content : undefined;
}

/** JSX text as React renders it: the indentation and line breaks around its lines are dropped. */
export function renderedText(text: string): string {
  const lines = text.split(/\r\n|\n|\r/);
  // As in React, a run of nothing but space counts its first line, so that no space is added to it.
  const lastFilled = Math.max(
    lines.findLastIndex((line) => /[^ \t]/.test(line)),
    0,
  );
  let rendered = '';
  lines.forEach((line, i) => {
    const spaced = line.replaceAll('\t', ' ');
    let from = 0;
    let to = spaced.length;
    // Not a pattern: `/ +$/` takes the square of the time for a long run of spaces.
    if (i > 0) while (spaced[from] === ' ') from += 1;
    if (i < lines.length - 1) while (to > from && spaced[to - 1] === ' ') to -= 1;
    const kept = spaced.slice(from, to);
    if (kept !== '') rendered += i === lastFilled ? kept : `${kept} `;
  });
  return rendered;
}

import type { Node } from 'web-tree-sitter';

/*
 * The rules that make two ways of writing the same code give the same hash (FR-10). The structure
 * of the tree stays, so parentheses and semicolons can be left out without joining what they kept
 * apart.
 */

/** Text in the normalized tree that stands for itself, in place of nodes of the source. */
export type Token = string;

export const token = (type: string, text: string): Token =>
  `${type} ${JSON.stringify(text.replaceAll('\r\n', '\n'))};`;

const notComments = (node: Node) => node.namedChildren.filter((c) => c.type !== 'comment');

/** The node that stands for this one: parentheses and a lone leading `|` or `&` add nothing. */
export function simplified(node: Node): Node {
  const inner = simplerOnce(node);
  return inner ? simplified(inner) : node;
}

function simplerOnce(node: Node): Node | undefined {
  const inside = notComments(node);
  const [only] = inside;
  if (inside.length !== 1 || !only) return undefined;
  switch (node.type) {
    case 'parenthesized_expression':
    case 'parenthesized_type':
      // `(a?.b).c` ends the optional chain, so these parentheses have a meaning.
      return node.descendantsOfType('optional_chain').length === 0 ? only : undefined;
    case 'union_type':
    case 'intersection_type':
      return only;
    case 'formal_parameters': {
      // `(x) => x` is `x => x`.
      if (node.parent?.type !== 'arrow_function') return undefined;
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
  if (child.type === 'comment' || child.type === ';') return true;
  if (child.type === 'empty_statement') return blocks.has(parent.type);
  if (child.type === 'jsx_expression') {
    return child.namedChildCount > 0 && notComments(child).length === 0;
  }
  if (child.type !== ',') return false;
  if (separatorsOnly.has(parent.type)) return true;
  // A trailing comma, unless it makes a hole in an array.
  const previous = children.slice(0, index).findLast((c) => c.type !== 'comment')?.type;
  const next = children.slice(index + 1).find((c) => c.type !== 'comment')?.type;
  return closers.has(next ?? '') && previous !== ',' && previous !== '[';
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

/** A string without its quotes; a key that does not need them is written as a plain name. */
export function stringToken(node: Node, parent: Node | null): Token {
  const content = node.text
    .slice(1, -1)
    .replace(/\\(.)/gsu, (written, c: string) => (c === '"' || c === "'" ? c : written));
  const isKey =
    parent !== null &&
    keyOwners.has(parent.type) &&
    ['key', 'name', 'property'].some((field) => parent.childForFieldName(field)?.id === node.id);
  return isKey && identifier.test(content)
    ? token('property_identifier', content)
    : token('string', content);
}

export const isJsxText = (node: Node) =>
  node.type === 'jsx_text' || node.type === 'html_character_reference';

/** JSX text as React renders it: the indentation and line breaks around its lines are dropped. */
export function renderedText(text: string): string {
  const lines = text.split(/\r\n|\n|\r/);
  const lastFilled = lines.findLastIndex((line) => /[^ \t]/.test(line));
  let rendered = '';
  lines.forEach((line, i) => {
    let kept = line.replaceAll('\t', ' ');
    if (i > 0) kept = kept.replace(/^ +/, '');
    if (i < lines.length - 1) kept = kept.replace(/ +$/, '');
    if (kept !== '') rendered += i === lastFilled ? kept : `${kept} `;
  });
  return rendered;
}

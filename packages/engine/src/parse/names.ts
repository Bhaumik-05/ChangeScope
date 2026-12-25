import type { Node } from 'web-tree-sitter';

/** The name a property or method is written with, or nothing when it is computed. */
export function propertyName(key: Node): string | undefined {
  if (key.type === 'computed_property_name') return undefined;
  if (key.type === 'string') return key.text.slice(1, -1) || undefined;
  return key.text;
}

/** The names that a binding target gives: one, or one for each name in a destructuring. */
export function boundNodes(target: Node): Node[] {
  switch (target.type) {
    case 'identifier':
    case 'shorthand_property_identifier_pattern':
      return [target];
    case 'object_pattern':
    case 'array_pattern':
    case 'rest_pattern':
      return target.namedChildren.flatMap(boundNodes);
    case 'pair_pattern':
    case 'assignment_pattern':
    case 'object_assignment_pattern': {
      const bound = target.childForFieldName(target.type === 'pair_pattern' ? 'value' : 'left');
      return bound ? boundNodes(bound) : [];
    }
    default:
      return [];
  }
}

const wrappers = new Set([
  'parenthesized_expression',
  'as_expression',
  'satisfies_expression',
  'non_null_expression',
  'type_assertion',
]);

/** The expression inside parentheses and type assertions. */
export function unwrap(expression: Node): Node {
  let node = expression;
  while (wrappers.has(node.type)) {
    const named = node.namedChildren.filter((c) => c.type !== 'comment');
    // `<T>x` has its type first; the other forms have their expression first.
    const inner = node.type === 'type_assertion' ? named.at(-1) : named[0];
    if (!inner) break;
    node = inner;
  }
  return node;
}

const functions = new Set(['arrow_function', 'function_expression', 'generator_function']);

export const isFunction = (value: Node) => functions.has(value.type);
export const isClass = (value: Node) => value.type === 'class';

const namespacedWrappers = new Set(['React.memo', 'React.forwardRef']);

/**
 * The function inside a call such as `asyncHandler(async () => {})`: a call of a plain name, or of
 * `React.memo` or `React.forwardRef`, with exactly one function written as an argument.
 */
export function wrappedFunction(value: Node): Node | undefined {
  if (value.type !== 'call_expression') return undefined;
  const callee = value.childForFieldName('function');
  if (!callee) return undefined;
  if (callee.type !== 'identifier' && !namespacedWrappers.has(callee.text)) return undefined;
  const written = value.childForFieldName('arguments')?.namedChildren ?? [];
  const found = written.map(unwrap).filter(isFunction);
  return found.length === 1 ? found[0] : undefined;
}

/** `require(…)` or `import(…)`, also awaited or with members read from it. */
export function isImportBinding(value: Node): boolean {
  let node: Node | null = value;
  while (node?.type === 'await_expression' || node?.type === 'member_expression') {
    node = node.type === 'await_expression' ? node.namedChild(0) : node.childForFieldName('object');
    if (node) node = unwrap(node);
  }
  const callee = node?.type === 'call_expression' ? node.childForFieldName('function') : null;
  return callee?.text === 'require' || callee?.type === 'import';
}

/** `module.exports` gives an empty name; `module.exports.x` and `exports.x` give `x`. */
function commonJsName(left: Node): string | undefined {
  if (left.type !== 'member_expression') return undefined;
  const object = left.childForFieldName('object')?.text;
  const property = left.childForFieldName('property')?.text;
  if (object === 'module' && property === 'exports') return '';
  return object === 'module.exports' || object === 'exports' ? property : undefined;
}

/** A statement that assigns to `module.exports` or `exports`, also through a chain. */
export function commonJsAssignment(
  statement: Node,
): { name: string; nameNode: Node | null; value: Node } | undefined {
  let value = statement.namedChild(0);
  let target: { name: string; nameNode: Node | null } | undefined;
  while (value?.type === 'assignment_expression') {
    const left = value.childForFieldName('left');
    const name = left ? commonJsName(left) : undefined;
    if (left && name !== undefined) {
      target ??= { name, nameNode: left.childForFieldName('property') };
    }
    const right = value.childForFieldName('right');
    value = right && unwrap(right);
  }
  return target && value ? { ...target, value } : undefined;
}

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

export const isComment = (node: Node) => node.type === 'comment' || node.type === 'html_comment';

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
    const named = node.namedChildren.filter((c) => !isComment(c));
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

const memberReads = new Set(['member_expression', 'subscript_expression']);

/** `require(…)` or `import(…)`, also awaited or with members read from it. */
export function isImportBinding(value: Node): boolean {
  let node: Node | null = value;
  while (node && (node.type === 'await_expression' || memberReads.has(node.type))) {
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

export interface CommonJsAssignment {
  /** Each target, outermost first; `module.exports` itself has an empty name. */
  targets: { name: string; nameNode: Node | null }[];
  value: Node;
}

/** What an assignment to `module.exports` or `exports` assigns, also through a chain. */
export function commonJsAssignment(expression: Node | null): CommonJsAssignment | undefined {
  let value = expression;
  const targets: CommonJsAssignment['targets'] = [];
  while (value?.type === 'assignment_expression') {
    const left: Node | null = value.childForFieldName('left');
    const name = left ? commonJsName(left) : undefined;
    if (left && name !== undefined) {
      targets.push({ name, nameNode: left.childForFieldName('property') });
    }
    const right: Node | null = value.childForFieldName('right');
    value = right && unwrap(right);
  }
  return targets.length > 0 && value ? { targets, value } : undefined;
}

/**
 * The name in a call such as `memo(App)`, which is exported when the call is. Only a name with a
 * capital letter counts: `start(config)` exports what the call returns, not `config`.
 */
export function wrappedName(value: Node): string | undefined {
  if (value.type !== 'call_expression') return undefined;
  const callee = value.childForFieldName('function');
  if (!callee) return undefined;
  if (callee.type !== 'identifier' && !namespacedWrappers.has(callee.text)) return undefined;
  const written = value.childForFieldName('arguments')?.namedChildren ?? [];
  const [only, ...others] = written.filter((c) => !isComment(c));
  if (only?.type !== 'identifier' || others.length > 0) return undefined;
  return /^\p{Lu}/u.test(only.text) ? only.text : undefined;
}

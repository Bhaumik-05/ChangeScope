import type { Node } from 'web-tree-sitter';
import { pushReversed } from './stack.ts';

/** The name a property or method is written with, or nothing when it is computed. */
export function propertyName(key: Node): string | undefined {
  if (key.type === 'computed_property_name') return undefined;
  if (key.type === 'string') return key.text.slice(1, -1) || undefined;
  return key.text;
}

/** The names that a binding target gives: one, or one for each name in a destructuring. */
export function boundNodes(target: Node): Node[] {
  const found: Node[] = [];
  const pending = [target];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    switch (node.type) {
      case 'identifier':
      case 'shorthand_property_identifier_pattern':
        found.push(node);
        break;
      case 'object_pattern':
      case 'array_pattern':
      case 'rest_pattern':
        pushReversed(pending, node.namedChildren);
        break;
      case 'pair_pattern':
      case 'assignment_pattern':
      case 'object_assignment_pattern': {
        const bound = node.childForFieldName(node.type === 'pair_pattern' ? 'value' : 'left');
        if (bound) pending.push(bound);
      }
    }
  }
  return found;
}

export const isComment = (node: Node) => node.type === 'comment' || node.type === 'html_comment';

/*
 * A comment can be written anywhere, so neither "the first child" nor the text of a node that has
 * several tokens can be relied on.
 */

/** The first named child that is not a comment. */
export const firstCode = (node: Node): Node | undefined =>
  node.namedChildren.find((c) => !isComment(c));

/** A name or a chain of names, such as `React.memo`; nothing for any other expression. */
export function dottedName(node: Node): string | undefined {
  const names: string[] = [];
  let current = node;
  while (current.type === 'member_expression') {
    const object = current.childForFieldName('object');
    const property = current.childForFieldName('property');
    if (!object || !property) return undefined;
    names.push(property.text);
    current = object;
  }
  if (current.type !== 'identifier') return undefined;
  names.push(current.text);
  return names.reverse().join('.');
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
/** React's own wrappers, whose first argument is the component; others may follow it. */
const reactWrappers = new Set(['memo', 'forwardRef', ...namespacedWrappers]);

/** The callee and the arguments of a call of a plain name or of a React wrapper. */
function wrapperCall(value: Node): { react: boolean; written: Node[] } | undefined {
  let call = value;
  for (;;) {
    if (call.type !== 'call_expression') return undefined;
    const callee = call.childForFieldName('function');
    if (!callee) return undefined;
    if (callee.type !== 'identifier' && !namespacedWrappers.has(dottedName(callee) ?? ''))
      return undefined;
    const written = (call.childForFieldName('arguments')?.namedChildren ?? [])
      .filter((c) => !isComment(c))
      .map(unwrap);
    const react = reactWrappers.has(dottedName(callee) ?? '');
    const [first] = written;
    // `memo(forwardRef(x))` wraps `x`.
    if (!react || !first || !isReactCall(first)) return { react, written };
    call = first;
  }
}

function isReactCall(value: Node): boolean {
  const callee = value.type === 'call_expression' ? value.childForFieldName('function') : null;
  return !!callee && reactWrappers.has(dottedName(callee) ?? '');
}

/**
 * The function inside a call such as `asyncHandler(async () => {})`, which has exactly one function
 * written as an argument, or inside `memo(…)` and `forwardRef(…)`, where it is the first one.
 */
export function wrappedFunction(value: Node): Node | undefined {
  const call = wrapperCall(value);
  if (!call) return undefined;
  if (call.react) {
    const [first] = call.written;
    return first && isFunction(first) ? first : undefined;
  }
  const found = call.written.filter(isFunction);
  return found.length === 1 ? found[0] : undefined;
}

/** The function inside an exported `memo(…)` or `forwardRef(…)`, which is then an entity. */
export function exportedInline(value: Node): Node | undefined {
  return wrapperCall(value)?.react ? wrappedFunction(value) : undefined;
}

/** `Schema(…)` or `m.Schema(…)`, with or without `new`: how Mongoose makes a schema. */
export function isSchema(value: Node): boolean {
  if (value.type !== 'new_expression' && value.type !== 'call_expression') return false;
  const made = value.childForFieldName(
    value.type === 'new_expression' ? 'constructor' : 'function',
  );
  return /^([^.]+\.)?Schema$/.test((made && dottedName(made)) ?? '');
}

/** The `X`, `methods` or `statics`, and `name` of `X.methods.name = …`, and what is assigned. */
export function schemaAssignment(expression: Node | undefined) {
  if (expression?.type !== 'assignment_expression') return undefined;
  const left = expression.childForFieldName('left');
  const right = expression.childForFieldName('right');
  const nameNode = left?.type === 'member_expression' && left.childForFieldName('property');
  if (!left || !right || !nameNode) return undefined;
  const [schema, part, name, ...rest] = dottedName(left)?.split('.') ?? [];
  if (!schema || !name || rest.length > 0) return undefined;
  if (part !== 'methods' && part !== 'statics') return undefined;
  return { schema, part, name, nameNode, value: unwrap(right) };
}

const memberReads = new Set(['member_expression', 'subscript_expression']);

/** `require(…)` or `import(…)`, also awaited or with members read from it. */
export function isImportBinding(value: Node): boolean {
  let node: Node | null = value;
  while (node && (node.type === 'await_expression' || memberReads.has(node.type))) {
    node =
      node.type === 'await_expression'
        ? (firstCode(node) ?? null)
        : node.childForFieldName('object');
    if (node) node = unwrap(node);
  }
  const callee = node?.type === 'call_expression' ? node.childForFieldName('function') : null;
  return callee?.text === 'require' || callee?.type === 'import';
}

/** `module.exports` gives an empty name; `module.exports.x` and `exports.x` give `x`. */
function commonJsName(left: Node): string | undefined {
  if (left.type !== 'member_expression') return undefined;
  const written = left.childForFieldName('object');
  const object = written ? dottedName(written) : undefined;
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
 * The name in a call such as `memo(App)`, which is exported with the call. `memo` and `forwardRef`
 * are given what they wrap, so any name counts. Another wrapper, such as `start(Config)`, exports
 * what the call returns, so its name counts only when it is that of a function or class of the file.
 */
export function wrappedName(value: Node): { name: string; react: boolean } | undefined {
  const call = wrapperCall(value);
  if (!call || (!call.react && call.written.length !== 1)) return undefined;
  const [first] = call.written;
  if (first?.type !== 'identifier') return undefined;
  if (!call.react && !/^\p{Lu}/u.test(first.text)) return undefined;
  return { name: first.text, react: call.react };
}

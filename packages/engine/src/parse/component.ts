import type { EntityKind } from '@cs/contracts';
import type { Node } from 'web-tree-sitter';
import { boundNodes, dottedName, firstCode, isFunction, unwrap } from './names.ts';
import type { Declaration } from './script.ts';
import { pushReversed } from './stack.ts';

/** What has `return` expressions of its own, besides a function expression. */
const ownScope = new Set([
  'function_declaration',
  'generator_function_declaration',
  'method_definition',
  'class_declaration',
  'class',
]);
/** The nodes that are JSX. A fragment is an element without a name. */
export const elements = new Set(['jsx_element', 'jsx_self_closing_element']);
const elementCalls = new Set(['createElement', 'React.createElement']);
const eitherSide = new Set(['&&', '||', '??']);

/** The names that one block, loop or `catch` declares, and the scope around it. */
interface Scope {
  names: Set<string>;
  parent: Scope | null;
}

const scopeTypes = new Set([
  'statement_block',
  'switch_body',
  'for_statement',
  'for_in_statement',
  'catch_clause',
]);

/** A node of a function body and the innermost scope that it is in. */
interface Own {
  node: Node;
  scope: Scope;
}

/** The nodes that bind the names which a node declares in its own block. */
function targetsOf(node: Node): (Node | null)[] {
  switch (node.type) {
    case 'lexical_declaration':
      return node.namedChildren.map((declarator) => declarator.childForFieldName('name'));
    case 'for_in_statement': {
      const kind = node.childForFieldName('kind')?.text;
      return kind === 'const' || kind === 'let' ? [node.childForFieldName('left')] : [];
    }
    case 'catch_clause':
      return [node.childForFieldName('parameter')];
    default:
      return [];
  }
}

/**
 * The nodes of a function body, leaving out what belongs to a function or class inside it, with the
 * names that each scope declares. A `var` belongs to the whole function, so no scope holds it.
 */
function ownNodes(body: Node): Own[] {
  const nodes: Own[] = [];
  const pending: Own[] = [{ node: body, scope: { names: new Set(), parent: null } }];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { node } = next;
    const opens = node !== body && scopeTypes.has(node.type);
    const scope = opens ? { names: new Set<string>(), parent: next.scope } : next.scope;
    nodes.push({ node, scope });
    for (const target of targetsOf(node)) {
      for (const bound of target ? boundNodes(target) : []) scope.names.add(bound.text);
    }
    const inside: Own[] = [];
    for (const child of node.namedChildren) {
      if (!isFunction(child) && !ownScope.has(child.type)) inside.push({ node: child, scope });
      else if (child.type.endsWith('_declaration')) {
        const name = child.childForFieldName('name')?.text;
        if (name !== undefined) scope.names.add(name);
      }
    }
    pushReversed(pending, inside);
  }
  return nodes;
}

/** The innermost scope that declares a name; the function's own, when none does. */
function declaring(name: string, scope: Scope): Scope {
  let current = scope;
  while (current.parent && !current.names.has(name)) current = current.parent;
  return current;
}

/** What is assigned to each variable, by the scope that declares it. */
function assignments(own: readonly Own[]): Map<Scope, Map<string, Own[]>> {
  const found = new Map<Scope, Map<string, Own[]>>();
  for (const { node, scope } of own) {
    const isDeclarator = node.type === 'variable_declarator';
    if (!isDeclarator && node.type !== 'assignment_expression') continue;
    const target = node.childForFieldName(isDeclarator ? 'name' : 'left');
    const value = node.childForFieldName(isDeclarator ? 'value' : 'right');
    if (target?.type !== 'identifier' || !value) continue;
    const name = target.text;
    const home = declaring(name, scope);
    const names = found.get(home) ?? new Map<string, Own[]>();
    found.set(home, names);
    const written = names.get(name) ?? [];
    names.set(name, written);
    written.push({ node: value, scope });
  }
  return found;
}

/**
 * Whether a function returns an element, itself or from the callback of a `map`. The callbacks are
 * taken from a list, not by recursion, which deeply nested ones would overflow.
 */
function returnsElement(fn: Node): boolean {
  const functions = [fn];
  for (let next = functions.pop(); next !== undefined; next = functions.pop()) {
    if (returnsItself(next, functions)) return true;
  }
  return false;
}

/** Looks at one function, and adds the callbacks of the `map` calls that it returns. */
function returnsItself(fn: Node, callbacks: Node[]): boolean {
  const body = fn.childForFieldName('body');
  if (!body) return false;
  const whole: Scope = { names: new Set(), parent: null };
  const own = body.type === 'statement_block' ? ownNodes(body) : [];
  const written = assignments(own);
  const followed = new Map<Scope, Set<string>>();

  /** Whether one of the expressions is an element, or leads to one. */
  function gives(returned: readonly Own[]): boolean {
    const pending = [...returned].reverse();
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      const node = unwrap(next.node);
      const { scope } = next;
      const also = (child: Node | null) => {
        if (child) pending.push({ node: child, scope });
      };
      if (elements.has(node.type)) return true;
      if (node.type === 'ternary_expression') {
        also(node.childForFieldName('consequence'));
        also(node.childForFieldName('alternative'));
      } else if (node.type === 'binary_expression') {
        const operator = node.childForFieldName('operator')?.text ?? '';
        if (eitherSide.has(operator)) also(node.childForFieldName('right'));
      } else if (node.type === 'identifier') {
        const name = node.text;
        const home = declaring(name, scope);
        const seen = followed.get(home) ?? new Set<string>();
        followed.set(home, seen);
        if (seen.has(name)) continue;
        seen.add(name);
        pushReversed(pending, written.get(home)?.get(name) ?? []);
      } else if (node.type === 'call_expression') {
        const callee = node.childForFieldName('function');
        if (!callee) continue;
        if (elementCalls.has(dottedName(callee) ?? '')) return true;
        if (callee.childForFieldName('property')?.text !== 'map') continue;
        const written = node.childForFieldName('arguments');
        const callback = written && firstCode(written);
        if (callback && isFunction(callback)) callbacks.push(callback);
      }
    }
    return false;
  }

  if (body.type !== 'statement_block') return gives([{ node: body, scope: whole }]);
  return gives(
    own.flatMap(({ node, scope }) => {
      const value = node.type === 'return_statement' ? firstCode(node) : undefined;
      return value ? [{ node: value, scope }] : [];
    }),
  );
}

const baseClasses = new Set(['Component', 'PureComponent']);

/** The local names under which a file takes `Component` or `PureComponent` from React. */
export function reactBaseNames(root: Node): Set<string> {
  const names = new Set(['React.Component', 'React.PureComponent']);
  for (const statement of root.namedChildren) {
    if (statement.type === 'import_statement') {
      if (statement.childForFieldName('source')?.text.slice(1, -1) !== 'react') continue;
      const clause = statement.namedChildren.find((c) => c.type === 'import_clause');
      for (const whole of clause?.namedChildren ?? []) {
        const local =
          whole.type === 'identifier'
            ? whole.text
            : whole.type === 'namespace_import'
              ? firstCode(whole)?.text
              : undefined;
        if (local === undefined) continue;
        for (const base of baseClasses) names.add(`${local}.${base}`);
      }
      for (const specifier of statement.descendantsOfType('import_specifier')) {
        const imported = specifier?.childForFieldName('name')?.text ?? '';
        const local = specifier?.childForFieldName('alias')?.text ?? imported;
        if (baseClasses.has(imported)) names.add(local);
      }
      continue;
    }
    for (const declarator of statement.namedChildren) {
      const value = declarator.childForFieldName('value');
      const loaded = value?.childForFieldName('arguments');
      if (value?.childForFieldName('function')?.text !== 'require') continue;
      if ((loaded && firstCode(loaded))?.text.slice(1, -1) !== 'react') continue;
      for (const bound of declarator.childForFieldName('name')?.namedChildren ?? []) {
        if (baseClasses.has(bound.text)) names.add(bound.text);
      }
    }
  }
  return names;
}

function extendsOneOf(value: Node, names: ReadonlySet<string>): boolean {
  const heritage = value.namedChildren.find((c) => c.type === 'class_heritage');
  // TypeScript puts the base class in an `extends` clause; JavaScript has it directly.
  const clause = heritage?.namedChildren.find((c) => c.type === 'extends_clause');
  const base = clause ? clause.childForFieldName('value') : heritage && firstCode(heritage);
  return !!base && names.has(dottedName(base) ?? '');
}

/** A `function` can be a hook or a component, and a `class` a component (FR-10). */
export function refinedKind(
  { kind, name, value }: Declaration,
  reactBases: ReadonlySet<string>,
): EntityKind {
  if (kind === 'function') {
    if (/^use[A-Z0-9]/.test(name)) return 'hook';
    if (/^\p{Lu}/u.test(name) && returnsElement(value)) return 'component';
  }
  if (kind === 'class' && extendsOneOf(value, reactBases)) return 'component';
  return kind;
}

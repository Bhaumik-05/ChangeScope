import type { EntityKind } from '@cs/contracts';
import type { Node } from 'web-tree-sitter';
import { isFunction, unwrap } from './names.ts';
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
const elements = new Set(['jsx_element', 'jsx_self_closing_element']);
const elementCalls = new Set(['createElement', 'React.createElement']);
const eitherSide = new Set(['&&', '||', '??']);

/** The nodes of a function body, leaving out what belongs to a function or class inside it. */
function ownNodes(body: Node): Node[] {
  const nodes: Node[] = [];
  const pending = [body];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    nodes.push(node);
    pushReversed(
      pending,
      node.namedChildren.filter((c) => !isFunction(c) && !ownScope.has(c.type)),
    );
  }
  return nodes;
}

/** Whether any of a function's own `return` expressions gives a React element. */
function returnsElement(fn: Node): boolean {
  const body = fn.childForFieldName('body');
  if (!body) return false;
  const own = ownNodes(body);
  const followed = new Set<string>();

  /** The expressions that are assigned to a local variable. */
  const assigned = (name: string) =>
    own.flatMap((node) => {
      const declared = node.type === 'variable_declarator';
      if (!declared && node.type !== 'assignment_expression') return [];
      const target = node.childForFieldName(declared ? 'name' : 'left');
      const value = node.childForFieldName(declared ? 'value' : 'right');
      return target?.text === name && value ? [value] : [];
    });

  /** Whether one of the expressions is an element, or leads to one. */
  function gives(written: Node | null): boolean {
    const pending = [written];
    while (pending.length > 0) {
      const next = pending.pop();
      if (!next) continue;
      const node = unwrap(next);
      if (elements.has(node.type)) return true;
      if (node.type === 'ternary_expression') {
        pending.push(node.childForFieldName('consequence'));
        pending.push(node.childForFieldName('alternative'));
      } else if (node.type === 'binary_expression') {
        const operator = node.childForFieldName('operator')?.text ?? '';
        if (eitherSide.has(operator)) pending.push(node.childForFieldName('right'));
      } else if (node.type === 'identifier') {
        if (followed.has(node.text)) continue;
        followed.add(node.text);
        pushReversed(pending, assigned(node.text));
      } else if (node.type === 'call_expression' && givenByCall(node)) return true;
    }
    return false;
  }

  function givenByCall(call: Node): boolean {
    const callee = call.childForFieldName('function');
    if (!callee) return false;
    if (elementCalls.has(callee.text)) return true;
    if (callee.childForFieldName('property')?.text !== 'map') return false;
    const callback = call.childForFieldName('arguments')?.namedChild(0);
    return !!callback && isFunction(callback) && returnsElement(callback);
  }

  if (body.type !== 'statement_block') return gives(body);
  return own.some((node) => node.type === 'return_statement' && gives(node.namedChild(0)));
}

const baseClasses = new Set(['Component', 'PureComponent']);

/** The local names under which a file takes `Component` or `PureComponent` from React. */
export function reactBaseNames(root: Node): Set<string> {
  const names = new Set(['React.Component', 'React.PureComponent']);
  for (const statement of root.namedChildren) {
    if (statement.type === 'import_statement') {
      if (statement.childForFieldName('source')?.text.slice(1, -1) !== 'react') continue;
      for (const specifier of statement.descendantsOfType('import_specifier')) {
        const imported = specifier?.childForFieldName('name')?.text ?? '';
        const local = specifier?.childForFieldName('alias')?.text ?? imported;
        if (baseClasses.has(imported)) names.add(local);
      }
      continue;
    }
    for (const declarator of statement.namedChildren) {
      const value = declarator.childForFieldName('value')?.text;
      if (value !== "require('react')" && value !== 'require("react")') continue;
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
  const base = clause ? clause.childForFieldName('value') : heritage?.namedChild(0);
  return !!base && names.has(base.text);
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

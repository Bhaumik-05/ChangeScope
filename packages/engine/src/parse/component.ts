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

/** A node of a function body, with the blocks inside the body that it is in, outermost first. */
interface Own {
  node: Node;
  blocks: Node[];
}

const blockTypes = new Set(['statement_block', 'switch_body']);

/** The nodes of a function body, leaving out what belongs to a function or class inside it. */
function ownNodes(body: Node): Own[] {
  const nodes: Own[] = [];
  const pending: Own[] = [{ node: body, blocks: [] }];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    nodes.push(next);
    const { node } = next;
    const blocks =
      node !== body && blockTypes.has(node.type) ? [...next.blocks, node] : next.blocks;
    pushReversed(
      pending,
      node.namedChildren
        .filter((c) => !isFunction(c) && !ownScope.has(c.type))
        .map((child) => ({ node: child, blocks })),
    );
  }
  return nodes;
}

/** Which of its blocks, if any, declares a name with `let` or `const`. */
function declaringBlock(
  name: string,
  blocks: readonly Node[],
  declared: ReadonlyMap<number, ReadonlySet<string>>,
): number | undefined {
  return blocks.findLast((block) => declared.get(block.id)?.has(name))?.id;
}

function returnsElement(fn: Node): boolean {
  const body = fn.childForFieldName('body');
  if (!body) return false;
  const own = ownNodes(body);
  const followed = new Set<string>();

  const declared = new Map<number, Set<string>>();
  for (const { node, blocks } of own) {
    const block = blocks.at(-1);
    if (!block || node.type !== 'lexical_declaration') continue;
    const names = declared.get(block.id) ?? new Set<string>();
    for (const declarator of node.namedChildren) {
      const name = declarator.childForFieldName('name')?.text;
      if (name !== undefined) names.add(name);
    }
    declared.set(block.id, names);
  }

  interface Written {
    node: Node | null;
    blocks: Node[];
  }

  /** The expressions that are assigned to the variable that `name` means in these blocks. */
  const assigned = (name: string, at: readonly Node[]): Written[] => {
    const meant = declaringBlock(name, at, declared);
    return own.flatMap(({ node, blocks }) => {
      const isDeclarator = node.type === 'variable_declarator';
      if (!isDeclarator && node.type !== 'assignment_expression') return [];
      const target = node.childForFieldName(isDeclarator ? 'name' : 'left');
      const value = node.childForFieldName(isDeclarator ? 'value' : 'right');
      if (target?.text !== name || !value) return [];
      return declaringBlock(name, blocks, declared) === meant ? [{ node: value, blocks }] : [];
    });
  };

  /** Whether one of the expressions is an element, or leads to one. */
  function gives(written: Written): boolean {
    const pending: Written[] = [written];
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      if (!next.node) continue;
      const node = unwrap(next.node);
      const { blocks } = next;
      const also = (field: string) => pending.push({ node: node.childForFieldName(field), blocks });
      if (elements.has(node.type)) return true;
      if (node.type === 'ternary_expression') {
        also('consequence');
        also('alternative');
      } else if (node.type === 'binary_expression') {
        if (eitherSide.has(node.childForFieldName('operator')?.text ?? '')) also('right');
      } else if (node.type === 'identifier') {
        const key = `${node.text} ${declaringBlock(node.text, blocks, declared)}`;
        if (followed.has(key)) continue;
        followed.add(key);
        pushReversed(pending, assigned(node.text, blocks));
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

  if (body.type !== 'statement_block') return gives({ node: body, blocks: [] });
  return own.some(
    ({ node, blocks }) =>
      node.type === 'return_statement' && gives({ node: node.namedChild(0), blocks }),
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
              ? whole.namedChild(0)?.text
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

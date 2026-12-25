import type { EntityKind } from '@cs/contracts';
import type { Node } from 'web-tree-sitter';
import {
  boundNodes,
  commonJsAssignment,
  isClass,
  isFunction,
  isImportBinding,
  propertyName,
  unwrap,
  wrappedFunction,
} from './names.ts';
import { pushReversed } from './stack.ts';

export interface Declaration {
  kind: EntityKind;
  name: string;
  qualifiedName: string;
  /** The syntax that makes up the declaration: its hash and its errors. */
  node: Node;
  /** Everything whose tokens are the declaration's own: `node`, with decorators and overloads. */
  parts: Node[];
  /** The function or class that is declared; for other kinds, `node`. */
  value: Node;
  /** Where the name is written; where the declaration starts, when nothing names it. */
  nameAt: Node;
  start: number;
  end: number;
  exported: boolean;
  /** An overload or a declaration without a body. */
  signatureOnly: boolean;
}

const declarationKinds = new Map<string, EntityKind>([
  ['function_declaration', 'function'],
  ['generator_function_declaration', 'function'],
  ['function_signature', 'function'],
  ['class_declaration', 'class'],
  ['abstract_class_declaration', 'class'],
  ['interface_declaration', 'interface'],
  ['type_alias_declaration', 'type'],
  ['enum_declaration', 'type'],
]);

const methodTypes = new Set(['method_definition', 'method_signature', 'abstract_method_signature']);
const signatureTypes = new Set([
  'function_signature',
  'method_signature',
  'abstract_method_signature',
]);
const fieldTypes = new Set(['field_definition', 'public_field_definition']);

/** Nodes whose children are still direct statements of the module or of a namespace. */
const moduleLevel = new Set([
  'program',
  'export_statement',
  'ambient_declaration',
  'expression_statement',
  'internal_module',
  'module',
]);
const moduleBlockParents = new Set(['internal_module', 'module', 'ambient_declaration']);

const join = (scope: string, name: string) => (scope === '' ? name : `${scope}.${name}`);

function firstToken(node: Node): Node {
  let first = node;
  while (first.firstChild) first = first.firstChild;
  return first;
}

/** Where the last token ends, leaving out a closing semicolon. */
export function endOf(node: Node): number {
  let last = node;
  for (;;) {
    const child = last.children.findLast((c) => c.type !== ';' && c.type !== 'comment');
    if (!child) return last.endIndex;
    last = child;
  }
}

/** The statement that a declaration starts with, through `export` and `declare`. */
function statementOf(node: Node): { outer: Node; exported: boolean } {
  let outer = node;
  let exported = false;
  for (let p = node.parent; p; p = p.parent) {
    if (p.type !== 'export_statement' && p.type !== 'ambient_declaration') break;
    exported ||= p.type === 'export_statement';
    outer = p;
  }
  return { outer, exported };
}

/** The decorators written before a class member; they are its siblings. */
function decoratorsOf(member: Node): Node[] {
  const decorators: Node[] = [];
  for (let s = member.previousNamedSibling; s; s = s.previousNamedSibling) {
    if (s.type === 'decorator') decorators.unshift(s);
    else if (s.type !== 'comment') break;
  }
  return decorators;
}

/** The declarations of a JavaScript or TypeScript tree, broken ones included. */
export function declarationsOf(root: Node): Declaration[] {
  const found: Declaration[] = [];
  /** The module-level declarations, which an export list or `module.exports` can name. */
  const topLevel: Declaration[] = [];
  const exportedNames = new Set<string>();
  /** The qualified name that each node gives to what is declared inside it. */
  const scopes = new Map<number, string>();

  function add(
    kind: EntityKind,
    scope: string,
    name: string,
    node: Node,
    {
      exported = false,
      decorators = [] as Node[],
      top = false,
      value = node,
      nameNode = undefined as Node | undefined,
    } = {},
  ): string {
    const qualifiedName = join(scope, name);
    const declaration = {
      kind,
      name,
      qualifiedName,
      node,
      parts: [...decorators, node],
      value,
      nameAt: nameNode ?? firstToken(node),
      start: (decorators[0] ?? node).startIndex,
      end: endOf(node),
      exported,
      signatureOnly: false,
    };
    found.push(declaration);
    if (top && scope === '') topLevel.push(declaration);
    return qualifiedName;
  }

  /** The function properties of an object, whose qualified names start with `scope`. */
  function addFunctionProperties(
    object: Node,
    scope: string,
    kind: 'method' | 'function',
    exported: boolean,
  ) {
    for (const member of object.namedChildren) {
      const isMethod = member.type === 'method_definition';
      if (!isMethod && member.type !== 'pair') continue;
      const key = member.childForFieldName(isMethod ? 'name' : 'key');
      const written = member.childForFieldName('value');
      const value = isMethod ? member : written && unwrap(written);
      if (!key || !value || (!isMethod && !isFunction(value))) continue;
      const name = propertyName(key);
      if (name !== undefined) {
        scopes.set(value.id, add(kind, scope, name, member, { exported, value, nameNode: key }));
      }
    }
  }

  /** A function or class that is given a name by what it is assigned or exported to. */
  function addValue(
    value: Node,
    scope: string,
    name: string,
    node: Node,
    options: { exported?: boolean; top?: boolean; nameNode?: Node | undefined },
  ): boolean {
    if (!isFunction(value) && !isClass(value)) return false;
    const kind = isClass(value) ? 'class' : 'function';
    scopes.set(value.id, add(kind, scope, name, node, { ...options, value }));
    return true;
  }

  function addBindings(statement: Node, scope: string, top: boolean) {
    const declarators = statement.namedChildren.filter((c) => c.type === 'variable_declarator');
    const { outer, exported } = statementOf(statement);

    for (const declarator of declarators) {
      const target = declarator.childForFieldName('name');
      if (!target) continue;
      const node = declarators.length === 1 ? outer : declarator;
      const written = declarator.childForFieldName('value');
      const value = written && unwrap(written);
      if (value && isImportBinding(value)) continue;
      if (value && target.type === 'identifier') {
        const callable = (top && wrappedFunction(value)) || value;
        const options = { exported, top, nameNode: target };
        if (addValue(callable, scope, target.text, node, options)) continue;
      }
      if (!top) continue;
      for (const bound of boundNodes(target)) {
        add('variable', scope, bound.text, node, { exported, top, nameNode: bound });
      }
      if (value?.type === 'object' && target.type === 'identifier') {
        addFunctionProperties(value, join(scope, target.text), 'method', false);
      }
    }
  }

  function addMembers(body: Node, scope: string) {
    for (const member of body.namedChildren) {
      const isMethod = methodTypes.has(member.type);
      if (!isMethod && !fieldTypes.has(member.type)) continue;
      const key = member.childForFieldName(
        member.type === 'field_definition' ? 'property' : 'name',
      );
      const written = member.childForFieldName('value');
      const value = isMethod ? member : written && unwrap(written);
      if (!key || !value || (!isMethod && !isFunction(value))) continue;
      const name = propertyName(key);
      if (name === undefined) continue;
      const decorators = decoratorsOf(member);
      scopes.set(
        value.id,
        add('method', scope, name, member, { decorators, value, nameNode: key }),
      );
    }
  }

  /** `export default …`, `export = x` and export lists. */
  function readExport(statement: Node) {
    if (statement.childForFieldName('source')) return;
    const written = statement.childForFieldName('value');
    if (written) {
      const value = unwrap(written);
      const name = value.childForFieldName('name')?.text ?? 'default';
      if (value.type === 'identifier') exportedNames.add(value.text);
      else if (value.type === 'object') addFunctionProperties(value, 'default', 'method', false);
      else {
        const nameNode = value.childForFieldName('name') ?? undefined;
        addValue(value, '', name, statement, { exported: true, nameNode });
      }
      return;
    }
    const assigned = statement.children.some((c) => c.type === '=');
    for (const child of statement.namedChildren) {
      if (assigned && child.type === 'identifier') exportedNames.add(child.text);
      if (child.type !== 'export_clause') continue;
      for (const specifier of child.namedChildren) {
        const local = specifier.childForFieldName('name');
        if (local) exportedNames.add(local.text);
      }
    }
  }

  /** `module.exports = …`, `module.exports.x = …` and `exports.x = …`. */
  function readCommonJs(statement: Node) {
    const assignment = commonJsAssignment(statement);
    if (!assignment) return;
    const { name: target, nameNode, value } = assignment;

    if (value.type === 'identifier') {
      exportedNames.add(value.text);
    } else if (target === '' && value.type === 'object') {
      addFunctionProperties(value, '', 'function', true);
      for (const member of value.namedChildren) {
        if (member.type === 'shorthand_property_identifier') exportedNames.add(member.text);
        const named = member.childForFieldName('value');
        if (named?.type === 'identifier') exportedNames.add(named.text);
      }
    } else {
      const ownName = value.childForFieldName('name');
      const name = target || (ownName?.text ?? 'default');
      const named = (target ? nameNode : ownName) ?? undefined;
      // `exports.x = wrap(…)` names a function as a binding does.
      const callable = (target && wrappedFunction(value)) || value;
      addValue(callable, '', name, statement, { exported: true, nameNode: named });
    }
  }

  const pending = [{ node: root, scope: '', top: true, parentType: '' }];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { node, scope, top, parentType } = next;
    const kind = declarationKinds.get(node.type);
    const name = node.childForFieldName('name');

    if (kind && name) {
      const { outer, exported } = statementOf(node);
      const qualifiedName = add(kind, scope, name.text, outer, {
        exported,
        top,
        value: node,
        nameNode: name,
      });
      const declaration = found.at(-1);
      if (declaration) declaration.signatureOnly = signatureTypes.has(node.type);
      if (kind === 'function' || kind === 'class') scopes.set(node.id, qualifiedName);
    } else if (node.type === 'lexical_declaration' || node.type === 'variable_declaration') {
      addBindings(node, scope, top);
    } else if (node.type === 'class_body') {
      const first = found.length;
      addMembers(node, scope);
      for (const member of found.slice(first)) {
        member.signatureOnly = signatureTypes.has(member.node.type);
      }
    } else if ((node.type === 'internal_module' || node.type === 'module') && name) {
      // `declare module 'x'` names another module, so it adds nothing to the names inside it.
      if (name.type !== 'string') scopes.set(node.id, join(scope, name.text));
    } else if (top && node.type === 'export_statement') {
      readExport(node);
    } else if (top && node.type === 'expression_statement') {
      readCommonJs(node);
    }

    const inner = scopes.get(node.id) ?? scope;
    // The body of a namespace is the one kind of block whose statements are at module level.
    const holdsModuleStatements =
      moduleLevel.has(node.type) ||
      (node.type === 'statement_block' && moduleBlockParents.has(parentType));
    const childTop = top && holdsModuleStatements;
    pushReversed(
      pending,
      node.namedChildren.map((child) => ({
        node: child,
        scope: inner,
        top: childTop,
        parentType: node.type,
      })),
    );
  }

  for (const declaration of topLevel) {
    declaration.exported ||= exportedNames.has(declaration.name);
  }
  return found;
}

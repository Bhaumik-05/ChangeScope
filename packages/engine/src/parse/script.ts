import type { Entity, EntityKind } from '@cs/contracts';
import type { Node } from 'web-tree-sitter';
import {
  boundNodes,
  commonJsAssignment,
  exportedInline,
  firstCode,
  isClass,
  isComment,
  isFunction,
  isImportBinding,
  isSchema,
  propertyAssignment,
  propertyName,
  unwrap,
  wrappedFunction,
  wrappedName,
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
  /** Overloads are merged only within one group: a module, and one of `get` and `set`. */
  group: string;
  /** An overload or a declaration without a body. */
  signatureOnly: boolean;
  details?: Entity['details'];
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
export const signatureTypes = new Set([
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
    const child = last.children.findLast((c) => c.type !== ';' && !isComment(c));
    if (!child) return last.endIndex;
    last = child;
  }
}

/**
 * The statement that a declaration starts with, through `export` and `declare`. The parents are
 * those that the walk has passed: asking a node for its parent is slow in a deep tree.
 */
function statementOf(
  node: Node,
  parents: ReadonlyMap<number, Node>,
): { outer: Node; exported: boolean } {
  let outer = node;
  let exported = false;
  for (let p = parents.get(node.id); p; p = parents.get(p.id)) {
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
    else if (!isComment(s)) break;
  }
  return decorators;
}

/** The declarations of a JavaScript or TypeScript tree, broken ones included. */
export function declarationsOf(root: Node): Declaration[] {
  const found: Declaration[] = [];
  /** The module-level declarations, which an export list or `module.exports` can name. */
  const topLevel: Declaration[] = [];
  const exportedNames = new Set<string>();
  /** Names that a wrapper exports, if they are those of functions or classes. */
  const wrappedNames = new Set<string>();
  /** The module-level bindings that hold a Mongoose schema. */
  const schemas = new Set<string>();
  /** The module-level bindings that hold an object literal. */
  const objects = new Set<string>();
  /** The qualified name that each node gives to what is declared inside it. */
  const scopes = new Map<number, string>();
  /** The parent of each node that the walk has come to. */
  const parents = new Map<number, Node>();
  /** The `declare module` that the walk is in. */
  let within = 0;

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
      prefix = [] as Node[],
      hashed = node,
    } = {},
  ): string {
    const qualifiedName = join(scope, name);
    const declaration = {
      kind,
      name,
      qualifiedName,
      node,
      parts: [...prefix, ...decorators, hashed],
      value,
      nameAt: nameNode ?? firstToken(node),
      start: (decorators[0] ?? node).startIndex,
      end: endOf(node),
      exported,
      group: `${within} ${node.children.find((c) => c.type === 'get' || c.type === 'set')?.type}`,
      signatureOnly: false,
    };
    found.push(declaration);
    if (top && scope === '') topLevel.push(declaration);
    return qualifiedName;
  }

  /**
   * The function properties of an object, whose qualified names start with `scope`, and those of the
   * objects written in it, which are methods. A list, not recursion, which deep ones would overflow.
   */
  function addFunctionProperties(
    object: Node,
    scope: string,
    kind: 'method' | 'function',
    exported: boolean,
    ofModule = false,
  ) {
    const pending = [{ object, scope, kind: kind as EntityKind, exported }];
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      const { scope, kind, exported } = next;
      for (const member of next.object.namedChildren) {
        const isMethod = member.type === 'method_definition';
        if (!isMethod && member.type !== 'pair') continue;
        const key = member.childForFieldName(isMethod ? 'name' : 'key');
        const name = key ? propertyName(key) : undefined;
        const written = member.childForFieldName('value');
        const inner = written && unwrap(written);
        const value = isMethod ? member : inner && ((ofModule && wrappedFunction(inner)) || inner);
        if (!key || name === undefined || !value) continue;
        if (value.type === 'object') {
          const nested = join(scope, name);
          pending.push({ object: value, scope: nested, kind: 'method', exported: false });
        } else if (isMethod || isFunction(value)) {
          scopes.set(value.id, add(kind, scope, name, member, { exported, value, nameNode: key }));
        }
      }
    }
  }

  /** A function or class that is given a name by what it is assigned or exported to. */
  function addValue(
    value: Node,
    scope: string,
    name: string,
    node: Node,
    options: {
      exported?: boolean;
      top?: boolean;
      nameNode?: Node | undefined;
      prefix?: Node[];
      hashed?: Node;
    },
  ): boolean {
    if (!isFunction(value) && !isClass(value)) return false;
    const kind = isClass(value) ? 'class' : 'function';
    scopes.set(value.id, add(kind, scope, name, node, { ...options, value }));
    return true;
  }

  /** The keywords of a statement of variables, such as `export const`. */
  function keywordsOf(statement: Node, outer: Node): Node[] {
    const keywords: Node[] = [];
    for (
      let n: Node | undefined = statement;
      n;
      n = n.id === outer.id ? undefined : parents.get(n.id)
    ) {
      keywords.unshift(...n.children.filter((c) => !c.isNamed && c.type !== ';' && c.type !== ','));
    }
    return keywords;
  }

  function addBindings(statement: Node, scope: string, top: boolean) {
    const declarators = statement.namedChildren.filter((c) => c.type === 'variable_declarator');
    const { outer, exported: byKeyword } = statementOf(statement, parents);
    // A declarator is hashed the same way whether or not others stand beside it.
    const prefix = keywordsOf(statement, outer);

    for (const declarator of declarators) {
      const target = declarator.childForFieldName('name');
      if (!target) continue;
      const node = declarators.length === 1 ? outer : declarator;
      const written = declarator.childForFieldName('value');
      // `const x = module.exports = …` also exports what `x` is given.
      const assignment = top ? commonJsAssignment(written && unwrap(written)) : undefined;
      const value = assignment?.value ?? (written && unwrap(written));
      const exported = byKeyword || assignment !== undefined;
      if (value && isImportBinding(value)) continue;
      if (top && scope === '' && value && isSchema(value)) schemas.add(target.text);
      if (value && target.type === 'identifier') {
        const callable = (top && wrappedFunction(value)) || value;
        const options = { exported, top, nameNode: target, prefix, hashed: declarator };
        if (addValue(callable, scope, target.text, node, options)) continue;
      }
      if (!top) continue;
      for (const bound of boundNodes(target)) {
        const options = { exported, top, nameNode: bound, prefix, hashed: declarator };
        add('variable', scope, bound.text, node, options);
      }
      if (value?.type === 'object' && target.type === 'identifier') {
        if (assignment?.targets.some((t) => t.name === '')) {
          addFunctionProperties(value, '', 'function', true, true);
        } else {
          addFunctionProperties(value, join(scope, target.text), 'method', false);
          if (scope === '' && !assignment) objects.add(target.text);
        }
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

  /** The bindings that the properties of an exported object name. */
  function addReferenced(object: Node) {
    for (const member of object.namedChildren) {
      if (member.type === 'shorthand_property_identifier') exportedNames.add(member.text);
      const named = member.childForFieldName('value');
      if (named?.type === 'identifier') exportedNames.add(named.text);
      const wrapped = named && wrappedName(unwrap(named));
      if (wrapped) addWrapped(wrapped);
    }
  }

  /** Notes the name that a wrapper such as `memo(App)` is given. */
  function addWrapped(wrapped: { name: string; react: boolean }) {
    (wrapped.react ? exportedNames : wrappedNames).add(wrapped.name);
  }

  /** `export default …`, `export = x` and export lists. */
  function readExport(statement: Node) {
    if (statement.childForFieldName('source')) return;
    const written = statement.childForFieldName('value');
    if (written) {
      const value = unwrap(written);
      const name = value.childForFieldName('name')?.text ?? 'default';
      const wrapped = wrappedName(value);
      if (value.type === 'identifier') exportedNames.add(value.text);
      else if (wrapped !== undefined) addWrapped(wrapped);
      else if (value.type === 'object') {
        addFunctionProperties(value, 'default', 'method', false, true);
        addReferenced(value);
      } else {
        const inline = exportedInline(value);
        const declaredValue = inline ?? value;
        const nameNode = declaredValue.childForFieldName('name') ?? undefined;
        const ownName = nameNode?.text ?? name;
        addValue(declaredValue, '', ownName, statement, { exported: true, nameNode });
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
    const assignment = commonJsAssignment(firstCode(statement) ?? null);
    if (!assignment) return;
    const { value } = assignment;
    const [first] = assignment.targets;
    if (!first) return;
    const { name: target, nameNode } = first;

    const wrapped = wrappedName(value);
    if (value.type === 'identifier') {
      exportedNames.add(value.text);
    } else if (wrapped !== undefined) {
      addWrapped(wrapped);
    } else if (target === '' && value.type === 'object') {
      addFunctionProperties(value, '', 'function', true, true);
      addReferenced(value);
    } else if (value.type === 'object') {
      addFunctionProperties(value, target, 'method', false, true);
    } else {
      // `exports.x = wrap(…)` names a function as a binding does; `module.exports` needs React's.
      const callable = (target ? wrappedFunction(value) : exportedInline(value)) ?? value;
      const ownName = callable.childForFieldName('name');
      const name = target || (ownName?.text ?? 'default');
      const named = (target ? nameNode : ownName) ?? undefined;
      addValue(callable, '', name, statement, { exported: true, nameNode: named });
    }
  }

  /**
   * `X.name = function …`, where `X` is an object of this file, and `X.methods.name = …` and
   * `X.statics.name = …`, where it is a schema.
   */
  function readAssignedFunction(statement: Node) {
    const assignment = propertyAssignment(firstCode(statement));
    if (!assignment || !isFunction(assignment.value)) return;
    const { names, nameNode, value } = assignment;
    const [owner = '', part = ''] = names;
    const ofObject = names.length === 2 && objects.has(owner);
    const ofSchema =
      names.length === 3 && schemas.has(owner) && (part === 'methods' || part === 'statics');
    if (!ofObject && !ofSchema) return;
    const scope = names.slice(0, -1).join('.');
    scopes.set(value.id, add('method', scope, nameNode.text, statement, { value, nameNode }));
  }

  const pending = [{ node: root, scope: '', top: true, parentType: '', module: 0 }];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { node, scope, top, parentType, module } = next;
    within = module;
    const kind = declarationKinds.get(node.type);
    const name = node.childForFieldName('name');

    if (kind && name) {
      const { outer, exported } = statementOf(node, parents);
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
    } else if (parentType === 'program' && node.type === 'export_statement') {
      readExport(node);
    } else if (parentType === 'program' && node.type === 'expression_statement') {
      readCommonJs(node);
      readAssignedFunction(node);
    }

    const inner = scopes.get(node.id) ?? scope;
    // The body of a namespace is the one kind of block whose statements are at module level.
    const holdsModuleStatements =
      moduleLevel.has(node.type) ||
      (node.type === 'statement_block' && moduleBlockParents.has(parentType));
    const childTop = top && holdsModuleStatements;
    const inModule = node.type === 'module' ? node.id : module;
    const children = node.namedChildren;
    for (const child of children) parents.set(child.id, node);
    pushReversed(
      pending,
      children.map((child) => ({
        node: child,
        scope: inner,
        top: childTop,
        parentType: node.type,
        module: inModule,
      })),
    );
  }

  for (const declaration of topLevel) {
    const wrappable = declaration.kind === 'function' || declaration.kind === 'class';
    declaration.exported ||=
      exportedNames.has(declaration.name) || (wrappable && wrappedNames.has(declaration.name));
  }
  return found;
}

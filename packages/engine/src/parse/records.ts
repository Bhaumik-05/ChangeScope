import type { Range } from '@cs/contracts';
import type { Node } from 'web-tree-sitter';
import {
  boundNodes,
  commonJsAssignment,
  exportedInline,
  firstCode,
  isClass,
  isComment,
  isFunction,
  propertyName,
  unwrap,
  wrappedFunction,
  wrappedName,
} from './names.ts';
import { endOf } from './script.ts';
import { pushReversed } from './stack.ts';
import type { BoundName, ExportRecord, ImportRecord } from './types.ts';

type RangeAt = (start: number, end: number) => Range;

const statementRange = (node: Node, rangeAt: RangeAt) => rangeAt(node.startIndex, endOf(node));

/** The text of a string, or of a template with nothing filled in. */
function literal(node: Node | undefined): string | undefined {
  const template =
    node?.type === 'template_string' &&
    !node.namedChildren.some((c) => c.type === 'template_substitution');
  return node?.type === 'string' || template ? node.text.slice(1, -1) : undefined;
}

const bound = (imported: string, local = imported): BoundName => ({ imported, local });

/** `name` or `name as alias`, in an import or export list. */
function specifiers(list: Node): { name: string; alias: string }[] {
  return list.namedChildren.flatMap((specifier) => {
    // Either may be written as a string: `export { a as 'b c' }`.
    const written = specifier.childForFieldName('name');
    const name = written ? propertyName(written) : undefined;
    if (name === undefined) return [];
    const alias = specifier.childForFieldName('alias');
    return [{ name, alias: (alias && propertyName(alias)) ?? name }];
  });
}

/** What an `import` statement or an `export … from` binds. */
function boundByStatement(statement: Node): BoundName[] {
  const names: BoundName[] = [];
  for (const part of statement.namedChildren) {
    if (part.type === 'export_clause') {
      for (const s of specifiers(part)) names.push(bound(s.name, s.alias));
    } else if (part.type === 'namespace_export') {
      names.push(bound('*', firstCode(part)?.text));
    } else if (part.type === 'import_require_clause') {
      names.push(bound('*', firstCode(part)?.text));
    } else if (part.type === 'import_clause') {
      for (const clause of part.namedChildren) {
        if (clause.type === 'identifier') names.push(bound('default', clause.text));
        if (clause.type === 'namespace_import') {
          names.push(bound('*', firstCode(clause)?.text));
        }
        if (clause.type === 'named_imports') {
          for (const s of specifiers(clause)) names.push(bound(s.name, s.alias));
        }
      }
    }
  }
  const star = statement.type === 'export_statement' && names.length === 0;
  return star && statement.children.some((c) => c.type === '*') ? [bound('*')] : names;
}

const passesValueOn = new Set([
  'await_expression',
  'parenthesized_expression',
  'as_expression',
  'satisfies_expression',
  'non_null_expression',
]);

/** The name of what `parent` reads from `node`; null when which one it is is not known. */
function memberRead(parent: Node, node: Node): string | null | undefined {
  if (parent.childForFieldName('object')?.id !== node.id) return undefined;
  if (parent.type === 'member_expression')
    return parent.childForFieldName('property')?.text ?? null;
  if (parent.type !== 'subscript_expression') return undefined;
  return literal(parent.childForFieldName('index') ?? undefined) ?? null;
}

/** What is read at the end of `path`, which starts at the module. */
function readAt(path: readonly string[], local?: string): BoundName {
  const [imported = '*', ...members] = path;
  return {
    imported,
    ...(members.length > 0 && { members }),
    ...(local !== undefined && { local }),
  };
}

/** The bindings of a destructuring, each with the path to what it holds. */
function destructured(pattern: Node, path: readonly string[]): BoundName[] {
  const names: BoundName[] = [];
  const pending: { node: Node; path: readonly string[] }[] = [{ node: pattern, path }];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { node } = next;
    if (node.type === 'identifier' || node.type === 'shorthand_property_identifier_pattern') {
      // A shorthand is its own key.
      const own = node.type === 'identifier' ? next.path : [...next.path, node.text];
      names.push(readAt(own, node.text));
    } else if (node.type === 'object_pattern') {
      pushReversed(
        pending,
        node.namedChildren.map((child) => ({ node: child, path: next.path })),
      );
    } else if (node.type === 'rest_pattern') {
      for (const bound of boundNodes(node)) names.push(readAt(next.path, bound.text));
    } else if (node.type === 'object_assignment_pattern' || node.type === 'assignment_pattern') {
      const left = node.childForFieldName('left');
      if (left) pending.push({ node: left, path: next.path });
    } else if (node.type === 'pair_pattern') {
      const written = node.childForFieldName('key');
      // A computed key names what is not known here.
      const key = written ? propertyName(written) : undefined;
      const value = node.childForFieldName('value');
      if (key !== undefined && value) pending.push({ node: value, path: [...next.path, key] });
    }
  }
  return names;
}

/**
 * A node and those above it. `Node.parent` searches down from the root, so asking for it at each
 * step up takes the square of the depth.
 */
interface Chain {
  node: Node;
  up?: Chain;
}

/** What a `require` or `import()` call reads from its module, and what holds it. */
function boundByCall({ node: call, up }: Chain): BoundName[] {
  const path: string[] = [];
  /** Without `await`, `import()` gives a promise, whose members are not those of the module. */
  let loaded = call.childForFieldName('function')?.type !== 'import';
  let node = call;
  let above = up;
  let called = false;
  while (above) {
    const parent = above.node;
    const member = memberRead(parent, node);
    if (member === null) return [];
    if (member !== undefined) {
      if (!loaded) return [];
      path.push(member);
    } else if (parent.type === 'call_expression') {
      // What is read after a call is read from its result.
      called = parent.childForFieldName('function')?.id === node.id;
      break;
    } else if (parent.type === 'await_expression') loaded = true;
    else if (!passesValueOn.has(parent.type)) break;
    node = parent;
    above = above.up;
  }
  const parent = above?.node;
  if (!called && parent?.type === 'variable_declarator') {
    const target = parent.childForFieldName('name');
    if (target?.type === 'identifier') return [readAt(path, target.text)];
    if (target?.type === 'object_pattern') return destructured(target, path);
  }
  return path.length > 0 ? [readAt(path)] : [];
}

/** Every `import`, `export … from`, `import()` and `require`, in source order. */
export function importsOf(root: Node, rangeAt: RangeAt): ImportRecord[] {
  const records: ImportRecord[] = [];
  const pending: Chain[] = [{ node: root }];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { node } = next;
    const children = node.namedChildren.map((child) => ({ node: child, up: next }));
    pushReversed(pending, children);

    if (node.type === 'import_statement' || node.type === 'export_statement') {
      const clause = node.namedChildren.find((c) => c.type === 'import_require_clause');
      const source = (clause ?? node).childForFieldName('source');
      if (!source) continue;
      records.push({
        specifier: source.text.slice(1, -1),
        names: boundByStatement(node),
        ...(node.type === 'export_statement' && { reexport: true }),
        range: statementRange(node, rangeAt),
      });
      continue;
    }

    if (node.type !== 'call_expression') continue;
    const callee = node.childForFieldName('function');
    if (
      callee?.type !== 'import' &&
      !(callee?.type === 'identifier' && callee.text === 'require')
    ) {
      continue;
    }
    const argument = node.childForFieldName('arguments')?.namedChildren.find((c) => !isComment(c));
    const specifier = literal(argument);
    records.push({
      ...(specifier !== undefined && { specifier }),
      names: boundByCall(next),
      range: rangeAt(node.startIndex, node.endIndex),
    });
  }
  return records;
}

type Exported = [local: string | undefined, exported: string];

/** Whether a value is a function or class, which is an entity under the name it is exported as. */
const declares = (value: Node) => isFunction(value) || isClass(value);

/** The name of what a value declares: its own, or `fallback`. None, when it declares nothing. */
function declaredName(value: Node | undefined, fallback: string): string | undefined {
  if (!value || !declares(value)) return undefined;
  return value.childForFieldName('name')?.text ?? fallback;
}

/** The name that a value gives as its own: a binding, also through a wrapper. */
function givenName(value: Node, wrappable: ReadonlySet<string>): string | undefined {
  if (value.type === 'identifier') return value.text;
  const wrapped = wrappedName(value);
  return wrapped && (wrapped.react || wrappable.has(wrapped.name)) ? wrapped.name : undefined;
}

function exportedByDeclaration(declaration: Node, isDefault: boolean): Exported[] {
  if (declaration.type === 'ambient_declaration') {
    const inner = firstCode(declaration);
    return inner ? exportedByDeclaration(inner, isDefault) : [];
  }
  const declarators = declaration.namedChildren.filter((c) => c.type === 'variable_declarator');
  if (declarators.length > 0) {
    return declarators.flatMap((declarator) => {
      const target = declarator.childForFieldName('name');
      return target ? boundNodes(target).map((n): Exported => [n.text, n.text]) : [];
    });
  }
  const name = declaration.childForFieldName('name')?.text;
  return name === undefined ? [] : [[name, isDefault ? 'default' : name]];
}

function exportedByStatement(statement: Node, wrappable: ReadonlySet<string>): Exported[] {
  if (statement.childForFieldName('source')) return [];
  const isDefault = statement.children.some((c) => c.type === 'default');
  const declaration = statement.childForFieldName('declaration');
  if (declaration) return exportedByDeclaration(declaration, isDefault);

  const written = statement.childForFieldName('value');
  if (written) {
    const value = unwrap(written);
    const inline = declaredName(exportedInline(value) ?? value, 'default');
    return [[givenName(value, wrappable) ?? inline, 'default']];
  }
  if (statement.children.some((c) => c.type === '=')) {
    const value = firstCode(statement);
    return [[value?.type === 'identifier' ? value.text : undefined, '=']];
  }
  const clause = statement.namedChildren.find((c) => c.type === 'export_clause');
  return clause ? specifiers(clause).map((s): Exported => [s.name, s.alias]) : [];
}

/** What `module.exports = …`, `module.exports.x = …` and `exports.x = …` export. */
function exportedByCommonJs(
  expression: Node | null,
  wrappable: ReadonlySet<string>,
  declaredAs?: string,
): Exported[] {
  const assignment = commonJsAssignment(expression);
  if (!assignment) return [];
  const { targets, value } = assignment;
  const known = declaredAs ?? givenName(value, wrappable);
  const [outer] = targets;
  // The outermost target decides which entity an inline value makes, as in the declarations.
  const inline = outer?.name ? wrappedFunction(value) : exportedInline(value);
  const made = declaredName(inline ?? value, 'default');
  const local = known ?? (made === undefined ? undefined : outer?.name || made);

  return targets.flatMap(({ name }): Exported[] => {
    if (name !== '') return [[local, name]];
    if (value.type !== 'object') return [[local, '=']];
    return value.namedChildren.flatMap((member): Exported[] => {
      if (member.type === 'spread_element') return [[undefined, '=']];
      if (member.type === 'shorthand_property_identifier') return [[member.text, member.text]];
      const key = member.childForFieldName(member.type === 'pair' ? 'key' : 'name');
      const exported = key ? propertyName(key) : undefined;
      if (exported === undefined) return [];
      const written = member.childForFieldName('value');
      const inner = written && unwrap(written);
      const given = inner ? givenName(inner, wrappable) : undefined;
      if (given !== undefined) return [[given, exported]];
      const made = !inner || declares(inner) || wrappedFunction(inner) !== undefined;
      return [[made ? exported : undefined, exported]];
    });
  });
}

/** What one statement of the file exports. */
function exportedBy(statement: Node, wrappable: ReadonlySet<string>): Exported[] {
  if (statement.type === 'export_statement') return exportedByStatement(statement, wrappable);
  if (statement.type === 'expression_statement') {
    return exportedByCommonJs(firstCode(statement) ?? null, wrappable);
  }
  // `const x = exports.y = …`
  return statement.namedChildren.flatMap((declarator) => {
    if (declarator.type !== 'variable_declarator') return [];
    const name = declarator.childForFieldName('name')?.text;
    const value = declarator.childForFieldName('value');
    return exportedByCommonJs(value && unwrap(value), wrappable, name);
  });
}

/** What the module exports by name, in source order (not what it re-exports). */
export function exportsOf(
  root: Node,
  rangeAt: RangeAt,
  wrappable: ReadonlySet<string>,
): ExportRecord[] {
  // Overloads export one name several times; the last statement is the implementation.
  const records = new Map<string, ExportRecord>();
  for (const statement of root.namedChildren) {
    for (const [local, exported] of exportedBy(statement, wrappable)) {
      const range = statementRange(statement, rangeAt);
      const record = { ...(local !== undefined && { local }), exported, range };
      records.set(`${local} ${exported}`, record);
    }
  }
  return [...records.values()];
}

import type { Range } from '@cs/contracts';
import type { Node } from 'web-tree-sitter';
import {
  boundNodes,
  commonJsAssignment,
  exportedInline,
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
    const name = specifier.childForFieldName('name')?.text;
    if (name === undefined) return [];
    return [{ name, alias: specifier.childForFieldName('alias')?.text ?? name }];
  });
}

/** What an `import` statement or an `export … from` binds. */
function boundByStatement(statement: Node): BoundName[] {
  const names: BoundName[] = [];
  for (const part of statement.namedChildren) {
    if (part.type === 'export_clause') {
      names.push(...specifiers(part).map((s) => bound(s.name, s.alias)));
    } else if (part.type === 'namespace_export') {
      names.push(bound('*', part.namedChild(0)?.text));
    } else if (part.type === 'import_require_clause') {
      names.push(bound('*', part.namedChild(0)?.text));
    } else if (part.type === 'import_clause') {
      for (const clause of part.namedChildren) {
        if (clause.type === 'identifier') names.push(bound('default', clause.text));
        if (clause.type === 'namespace_import') {
          names.push(bound('*', clause.namedChild(0)?.text));
        }
        if (clause.type === 'named_imports') {
          names.push(...specifiers(clause).map((s) => bound(s.name, s.alias)));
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

/** The variables that a `require` or `import()` call is bound to. */
function boundByCall(call: Node): BoundName[] {
  let node = call;
  let member: string | undefined;
  let parent = node.parent;
  while (parent) {
    if (member === undefined && parent.type === 'member_expression') {
      member = parent.childForFieldName('property')?.text;
    } else if (member === undefined && parent.type === 'subscript_expression') {
      const index = literal(parent.childForFieldName('index') ?? undefined);
      // Which name a computed index reads is not known.
      if (index === undefined) return [];
      member = index;
    } else if (!passesValueOn.has(parent.type)) break;
    node = parent;
    parent = node.parent;
  }
  if (parent?.type !== 'variable_declarator') return [];
  const target = parent.childForFieldName('name');
  if (target?.type === 'identifier') return [bound(member ?? '*', target.text)];
  // Names taken from a member of the module are not names of the module.
  if (target?.type !== 'object_pattern' || member !== undefined) return [];
  return target.namedChildren.flatMap((property) => {
    if (property.type === 'rest_pattern') {
      return boundNodes(property).map((n) => bound('*', n.text));
    }
    if (property.type !== 'pair_pattern') {
      return boundNodes(property).map((n) => bound(n.text));
    }
    const key = property.childForFieldName('key');
    const value = property.childForFieldName('value');
    const local = value?.type === 'assignment_pattern' ? value.childForFieldName('left') : value;
    return key && local?.type === 'identifier' ? [bound(key.text, local.text)] : [];
  });
}

/** Every `import`, `export … from`, `import()` and `require`, in source order. */
export function importsOf(root: Node, rangeAt: RangeAt): ImportRecord[] {
  const records: ImportRecord[] = [];
  const pending = [root];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    pushReversed(pending, node.namedChildren);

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
      names: boundByCall(node),
      range: rangeAt(node.startIndex, node.endIndex),
    });
  }
  return records;
}

type Exported = [local: string | undefined, exported: string];

const ownName = (value: Node) =>
  (exportedInline(value) ?? value).childForFieldName('name')?.text ?? 'default';

/** Whether a value is a function or class, which is an entity under the name it is exported as. */
const declares = (value: Node) => isFunction(value) || isClass(value);

function exportedByDeclaration(declaration: Node, isDefault: boolean): Exported[] {
  if (declaration.type === 'ambient_declaration') {
    const inner = declaration.namedChild(0);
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

function exportedByStatement(statement: Node): Exported[] {
  if (statement.childForFieldName('source')) return [];
  const isDefault = statement.children.some((c) => c.type === 'default');
  const declaration = statement.childForFieldName('declaration');
  if (declaration) return exportedByDeclaration(declaration, isDefault);

  const written = statement.childForFieldName('value');
  if (written) {
    const value = unwrap(written);
    const given = value.type === 'identifier' ? value.text : wrappedName(value);
    return [[given ?? ownName(value), 'default']];
  }
  if (statement.children.some((c) => c.type === '=')) {
    const value = statement.namedChild(0);
    return [[value?.type === 'identifier' ? value.text : 'default', '=']];
  }
  const clause = statement.namedChildren.find((c) => c.type === 'export_clause');
  return clause ? specifiers(clause).map((s): Exported => [s.name, s.alias]) : [];
}

/** What `module.exports = …`, `module.exports.x = …` and `exports.x = …` export. */
function exportedByCommonJs(expression: Node | null, declaredAs?: string): Exported[] {
  const assignment = commonJsAssignment(expression);
  if (!assignment) return [];
  const { targets, value } = assignment;
  const given = value.type === 'identifier' ? value.text : wrappedName(value);
  const known = declaredAs ?? given;
  const first = targets.find((t) => t.name !== '')?.name;
  // A value such as `compute(items)` has no name here, so none is given.
  const inline = declares(value) || wrappedFunction(value) !== undefined;
  const local = known ?? (inline ? first : undefined);

  return targets.flatMap(({ name }): Exported[] => {
    if (name !== '') return [[local, name]];
    if (value.type !== 'object') return [[known ?? ownName(value), '=']];
    return value.namedChildren.flatMap((member): Exported[] => {
      if (member.type === 'shorthand_property_identifier') return [[member.text, member.text]];
      const key = member.childForFieldName(member.type === 'pair' ? 'key' : 'name');
      const exported = key ? propertyName(key) : undefined;
      if (exported === undefined) return [];
      const written = member.childForFieldName('value');
      const inner = written && unwrap(written);
      if (inner?.type === 'identifier') return [[inner.text, exported]];
      const made = !inner || declares(inner) || wrappedFunction(inner) !== undefined;
      return [[made ? exported : undefined, exported]];
    });
  });
}

/** What one statement of the file exports. */
function exportedBy(statement: Node): Exported[] {
  if (statement.type === 'export_statement') return exportedByStatement(statement);
  if (statement.type === 'expression_statement') {
    return exportedByCommonJs(statement.namedChild(0));
  }
  // `const x = exports.y = …`
  return statement.namedChildren.flatMap((declarator) => {
    if (declarator.type !== 'variable_declarator') return [];
    const name = declarator.childForFieldName('name')?.text;
    const value = declarator.childForFieldName('value');
    return exportedByCommonJs(value && unwrap(value), name);
  });
}

/** What the module exports by name, in source order (not what it re-exports). */
export function exportsOf(root: Node, rangeAt: RangeAt): ExportRecord[] {
  // Overloads export one name several times; the last statement is the implementation.
  const records = new Map<string, ExportRecord>();
  for (const statement of root.namedChildren) {
    for (const [local, exported] of exportedBy(statement)) {
      const range = statementRange(statement, rangeAt);
      const record = { ...(local !== undefined && { local }), exported, range };
      records.set(`${local} ${exported}`, record);
    }
  }
  return [...records.values()];
}

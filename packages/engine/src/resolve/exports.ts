import ts from 'typescript';
import { isExportTarget, unwrap } from './syntax.ts';

/** What one export name stands for, as it is written. */
export type Exported =
  /** A name of the module itself, as in `export { a }`. */
  | { local: ts.Identifier }
  | { declaration: ts.Declaration }
  /** A value, with the places where an entity of it can be recorded. */
  | { value: ts.Expression; at: ts.Node[] }
  /** `export … from`; no `name` for the module itself. */
  | { from: string; name?: string };

export interface ModuleTable {
  named: Map<string, Exported[]>;
  /** The specifiers of `export * from`. */
  stars: string[];
  /** What `module.exports =` or `export =` gives. */
  whole?: Exported;
}

const hasModifier = (node: ts.Node, kind: ts.SyntaxKind) =>
  ts.canHaveModifiers(node) && !!ts.getModifiers(node)?.some((m) => m.kind === kind);

function boundNames(name: ts.BindingName): ts.BindingElement[] {
  if (ts.isIdentifier(name)) return [];
  return name.elements.flatMap((element) => {
    if (!ts.isBindingElement(element)) return [];
    return ts.isIdentifier(element.name) ? [element] : boundNames(element.name);
  });
}

/** What a module exports, read from its own statements (F03: only those export). */
export function moduleTable(file: ts.SourceFile): ModuleTable {
  const table: ModuleTable = { named: new Map(), stars: [] };
  const add = (name: string, exported: Exported) => {
    const held = table.named.get(name);
    if (held) held.push(exported);
    else table.named.set(name, [exported]);
  };

  /** `module.exports = …`, `exports.x = …`, also in a chain or a `const`. */
  function commonJs(expression: ts.Expression, statement: ts.Node) {
    const targets: ts.PropertyAccessExpression[] = [];
    let value = unwrap(expression);
    while (ts.isBinaryExpression(value) && value.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      if (isExportTarget(value.left)) targets.push(value.left);
      value = unwrap(value.right);
    }
    for (const target of targets) {
      if (target.getText() === 'module.exports') {
        table.whole = { value, at: [statement] };
      } else {
        add(target.name.text, { value, at: [target.name, statement] });
      }
    }
  }

  function declaration(statement: ts.Statement) {
    const isDefault = hasModifier(statement, ts.SyntaxKind.DefaultKeyword);
    if (ts.isVariableStatement(statement)) {
      for (const declared of statement.declarationList.declarations) {
        const each = ts.isIdentifier(declared.name) ? [declared] : boundNames(declared.name);
        for (const one of each) {
          if (ts.isIdentifier(one.name)) add(one.name.text, { declaration: one });
        }
      }
    } else if (ts.isDeclarationStatement(statement)) {
      const name = isDefault ? 'default' : statement.name?.text;
      if (name !== undefined) add(name, { declaration: statement });
    }
  }

  for (const statement of file.statements) {
    if (ts.isExportDeclaration(statement)) {
      const specifier = statement.moduleSpecifier;
      const from = specifier && ts.isStringLiteral(specifier) ? specifier.text : undefined;
      const clause = statement.exportClause;
      if (!clause) {
        if (from !== undefined) table.stars.push(from);
      } else if (ts.isNamespaceExport(clause)) {
        if (from !== undefined) add(clause.name.text, { from });
      } else {
        for (const { name, propertyName } of clause.elements) {
          const local = propertyName ?? name;
          if (from !== undefined) add(name.text, { from, name: local.text });
          else if (ts.isIdentifier(local)) add(name.text, { local });
        }
      }
    } else if (ts.isExportAssignment(statement)) {
      const exported = { value: statement.expression, at: [statement] };
      if (statement.isExportEquals) table.whole = exported;
      else add('default', exported);
    } else if (ts.isExpressionStatement(statement)) {
      commonJs(statement.expression, statement);
    } else {
      if (ts.isVariableStatement(statement)) {
        for (const { initializer } of statement.declarationList.declarations) {
          if (initializer) commonJs(initializer, statement);
        }
      }
      if (hasModifier(statement, ts.SyntaxKind.ExportKeyword)) declaration(statement);
    }
  }
  return table;
}

import ts from 'typescript';
import { isExportTarget, unwrap } from './syntax.ts';

/** What one export name stands for, as it is written. */
export type Exported =
  /** A name of the module itself, as in `export { a }`. */
  | { local: ts.Identifier }
  | { declaration: ts.Declaration }
  /**
   * A value, with the places where an entity of it can be recorded, the last of them where it is
   * set. `conditional`: it is set in a block, which may not run.
   */
  | { value: ts.Expression; at: ts.Node[]; conditional?: true }
  /** `export … from`; no `name` for the module itself. */
  | { from: string; name?: string };

export interface ModuleTable {
  named: Map<string, Exported[]>;
  /** The specifiers of `export * from`. */
  stars: string[];
  /** What `module.exports =` or `export =` gives; several when it is set in blocks. */
  wholes: Exported[];
}

export const isConditional = (exported: Exported) =>
  'conditional' in exported && exported.conditional === true;

const hasModifier = (node: ts.Node, kind: ts.SyntaxKind) =>
  ts.canHaveModifiers(node) && !!ts.getModifiers(node)?.some((m) => m.kind === kind);

function boundNames(name: ts.BindingName): ts.BindingElement[] {
  if (ts.isIdentifier(name)) return [];
  return name.elements.flatMap((element) => {
    if (!ts.isBindingElement(element)) return [];
    return ts.isIdentifier(element.name) ? [element] : boundNames(element.name);
  });
}

/** The parts of `a, b, c`. */
function commaParts(expression: ts.Expression): ts.Expression[] {
  const parts: ts.Expression[] = [];
  let rest = unwrap(expression);
  while (ts.isBinaryExpression(rest) && rest.operatorToken.kind === ts.SyntaxKind.CommaToken) {
    parts.unshift(rest.right);
    rest = unwrap(rest.left);
  }
  return [rest, ...parts];
}

/** What of a statement can hold other statements that run with it: not a function or a class. */
const holdsStatements = (node: ts.Node) =>
  (ts.isStatement(node) && !ts.isDeclarationStatement(node)) ||
  // The compiler does not call the block of a `try` a statement.
  ts.isBlock(node) ||
  ts.isCaseBlock(node) ||
  ts.isCaseOrDefaultClause(node) ||
  ts.isCatchClause(node);

/** What a module exports, read from its own statements and the blocks in them. */
export function moduleTable(file: ts.SourceFile): ModuleTable {
  const table: ModuleTable = { named: new Map(), stars: [], wholes: [] };
  const add = (name: string, exported: Exported) => {
    const held = table.named.get(name);
    if (held) held.push(exported);
    else table.named.set(name, [exported]);
  };

  // What CommonJS statements have added so far, and whether `exports` still is what is exported.
  const added: [name: string, exported: Exported][] = [];
  let detached = false;

  /** `module.exports =` gives a new object: what was added to the old one is not on it. */
  function replace() {
    for (const [name, exported] of added) {
      const kept = table.named.get(name)?.filter((each) => each !== exported) ?? [];
      if (kept.length > 0) table.named.set(name, kept);
      else table.named.delete(name);
    }
    added.length = 0;
    detached = true;
  }

  const isExports = (node: ts.Expression) => {
    const text = node.getText();
    return text === 'module.exports' || (!detached && text === 'exports');
  };

  /** `{ ...module.exports, b }` has what was added, except what it writes after the spread. */
  function extend(value: ts.ObjectLiteralExpression): boolean {
    const spread = value.properties.findIndex(
      (each) => ts.isSpreadAssignment(each) && isExports(each.expression),
    );
    if (spread < 0) return false;
    for (const { name } of value.properties.slice(spread + 1)) {
      if (name && 'text' in name) table.named.delete(name.text);
    }
    detached = true;
    return true;
  }

  /** Adds an export by CommonJS. What is set for good replaces what a block before it set. */
  function give(name: string, exported: Exported) {
    const held = table.named.get(name);
    if (held && !isConditional(exported)) {
      table.named.set(
        name,
        held.filter((each) => !isConditional(each)),
      );
    }
    add(name, exported);
    added.push([name, exported]);
  }

  /** `Object.assign(module.exports, { a })`. Only object literals are read. */
  function assign(call: ts.CallExpression, at: ts.Node[], conditional?: { conditional: true }) {
    const [target, ...from] = call.arguments;
    if (call.expression.getText() !== 'Object.assign' || !target || !isExports(target)) return;
    for (const each of from.flatMap((x) => (ts.isObjectLiteralExpression(x) ? x.properties : []))) {
      if (!each.name || !('text' in each.name)) continue;
      let value: ts.Expression = call;
      if (ts.isPropertyAssignment(each)) value = each.initializer;
      else if (ts.isShorthandPropertyAssignment(each)) value = each.name;
      // A method written here has no entity: the call stands for it.
      give(each.name.text, { value, at: [each.name, ...at], ...conditional });
    }
  }

  /** `module.exports = …`, `exports.x = …`, also in a chain or a `const`, set at the last of `at`. */
  function commonJs(expression: ts.Expression, at: ts.Node[], conditional?: { conditional: true }) {
    const targets: ts.PropertyAccessExpression[] = [];
    let value = unwrap(expression);
    let rebinds = false;
    while (ts.isBinaryExpression(value) && value.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      if (isExportTarget(value.left)) targets.push(value.left);
      if (ts.isIdentifier(value.left) && value.left.text === 'exports') rebinds = true;
      value = unwrap(value.right);
    }
    const isWhole = (target: ts.Node) => target.getText() === 'module.exports';
    // `module.exports = exports` gives the object that is there already.
    if (targets.some(isWhole) && !isExports(value)) {
      if (conditional) detached = true;
      else {
        if (!ts.isObjectLiteralExpression(value) || !extend(value)) replace();
        table.wholes = [];
      }
      table.wholes.push({ value, at, ...conditional });
    }
    if (rebinds) detached = false;
    for (const target of targets) {
      // After `module.exports =`, `exports` is still the old object.
      if (isWhole(target) || (detached && target.expression.getText() === 'exports')) continue;
      give(target.name.text, { value, at: [target.name, ...at], ...conditional });
    }
    if (ts.isCallExpression(value)) assign(value, at, conditional);
  }

  /** What an expression statement or a `const` sets. */
  function run(statement: ts.Node, at: ts.Node[], conditional?: { conditional: true }) {
    if (ts.isExpressionStatement(statement)) {
      const parts = commaParts(statement.expression);
      for (const part of parts) commonJs(part, parts.length > 1 ? [...at, part] : at, conditional);
    } else if (ts.isVariableStatement(statement)) {
      for (const { initializer } of statement.declarationList.declarations) {
        if (initializer) commonJs(initializer, at, conditional);
      }
    }
  }

  /** The same for the statements in the blocks of a statement, at any depth. */
  function runBlocks(outer: ts.Node, statement: ts.Statement) {
    ts.forEachChild(outer, (inner) => {
      if (!holdsStatements(inner)) return;
      const before = detached;
      run(inner, [statement, inner], { conditional: true });
      runBlocks(inner, statement);
      // The other branches, and what follows, may run without this one.
      if (!ts.isBlock(outer) && !ts.isCaseOrDefaultClause(outer)) detached = before;
    });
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
      if (statement.isExportEquals) table.wholes = [exported];
      else add('default', exported);
    } else {
      run(statement, [statement]);
      if (holdsStatements(statement)) runBlocks(statement, statement);
      if (hasModifier(statement, ts.SyntaxKind.ExportKeyword)) declaration(statement);
    }
  }
  return table;
}

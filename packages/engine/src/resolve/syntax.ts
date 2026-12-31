import ts from 'typescript';

/** The expression inside parentheses, type assertions and `await`. */
export function unwrap(node: ts.Expression): ts.Expression {
  let inner = node;
  while (
    ts.isParenthesizedExpression(inner) ||
    ts.isAsExpression(inner) ||
    ts.isSatisfiesExpression(inner) ||
    ts.isNonNullExpression(inner) ||
    ts.isAwaitExpression(inner)
  ) {
    inner = inner.expression;
  }
  return inner;
}

/** The `m` of `require('m')` or `await import('m')`: without `await`, `import` gives a promise. */
export function loadedModule(node: ts.Expression): string | undefined {
  if (!ts.isCallExpression(node)) return undefined;
  const callee = node.expression;
  if (callee.kind === ts.SyntaxKind.ImportKeyword) {
    let outer = node.parent;
    while (ts.isParenthesizedExpression(outer)) outer = outer.parent;
    if (!ts.isAwaitExpression(outer)) return undefined;
  }
  const loads =
    callee.kind === ts.SyntaxKind.ImportKeyword ||
    (ts.isIdentifier(callee) && callee.text === 'require');
  const [specifier] = node.arguments;
  return loads && specifier && ts.isStringLiteralLike(specifier) ? specifier.text : undefined;
}

/** Whether a node is `require('m')`, which stands for what the module assigns to `module.exports`. */
export const isRequire = (node: ts.Node): node is ts.CallExpression =>
  ts.isCallExpression(node) && ts.isIdentifier(node.expression) && loadedModule(node) !== undefined;

/** The specifier that a declaration takes its value from: an `import`, or a `require`. */
export function importedSpecifier(declaration: ts.Declaration): string | undefined {
  const written = (specifier: ts.Expression) =>
    ts.isStringLiteralLike(specifier) ? specifier.text : undefined;
  if (ts.isImportSpecifier(declaration)) {
    return written(declaration.parent.parent.parent.moduleSpecifier);
  }
  if (ts.isImportClause(declaration)) return written(declaration.parent.moduleSpecifier);
  if (ts.isNamespaceImport(declaration)) {
    return written(declaration.parent.parent.moduleSpecifier);
  }
  if (ts.isImportEqualsDeclaration(declaration)) {
    const reference = declaration.moduleReference;
    return ts.isExternalModuleReference(reference) ? written(reference.expression) : undefined;
  }
  let node: ts.Node = declaration;
  while (ts.isBindingElement(node)) node = node.parent.parent;
  if (!ts.isVariableDeclaration(node) || !node.initializer) return undefined;
  let loaded = unwrap(node.initializer);
  while (ts.isPropertyAccessExpression(loaded)) loaded = unwrap(loaded.expression);
  return loadedModule(loaded);
}

/**
 * Whether a binding takes what has its name. A rest element and an element of an array take
 * something else, so the name they give says nothing about a module.
 */
export function takesByName(declaration: ts.Declaration): boolean {
  let node: ts.Node = declaration;
  while (ts.isBindingElement(node)) {
    if (node.dotDotDotToken || ts.isArrayBindingPattern(node.parent)) return false;
    node = node.parent.parent;
  }
  return true;
}

/** `module.exports`, `module.exports.x` or `exports.x`; not `exports.x.y`, a property of an export. */
export const isExportTarget = (node: ts.Expression): node is ts.PropertyAccessExpression =>
  ts.isPropertyAccessExpression(node) &&
  (node.getText() === 'module.exports' ||
    /^(module\.exports|exports)$/.test(node.expression.getText()));

export const wrappers = new Set(['memo', 'forwardRef', 'React.memo', 'React.forwardRef']);

/** Whether every object has a member of this name, such as `toString`. */
export function isInherited(name: ts.Node): boolean {
  return ts.isIdentifier(name) && Object.hasOwn(Object.prototype, name.text);
}

/** Whether the name is what `a.name = …` sets. */
export function isSet(name: ts.Node): boolean {
  const access = name.parent;
  const { parent } = access;
  return (
    ts.isPropertyAccessExpression(access) &&
    ts.isBinaryExpression(parent) &&
    parent.left === access &&
    parent.operatorToken.kind === ts.SyntaxKind.EqualsToken
  );
}

/** What of a statement can hold other statements that run with it: not a function or a class. */
export const holdsStatements = (node: ts.Node) =>
  (ts.isStatement(node) && !ts.isDeclarationStatement(node)) ||
  // The compiler does not call the block of a `try` a statement.
  ts.isBlock(node) ||
  ts.isCaseBlock(node) ||
  ts.isCaseOrDefaultClause(node) ||
  ts.isCatchClause(node);

/** Whether a node is what the names of a `var` belong to: a file, a namespace or a function body. */
const holdsVars = (node: ts.Node) =>
  ts.isSourceFile(node) ||
  ts.isModuleBlock(node) ||
  (ts.isBlock(node) &&
    (ts.isFunctionLike(node.parent) || ts.isClassStaticBlockDeclaration(node.parent)));

/** The variables of a `var` statement that are given a value. One without a value sets nothing. */
const givenVars = (node: ts.Node): ts.VariableDeclaration[] =>
  ts.isVariableStatement(node) && !(node.declarationList.flags & ts.NodeFlags.BlockScoped)
    ? node.declarationList.declarations.filter((each) => each.initializer !== undefined)
    : [];

/** Whether code is JavaScript that is not strict as a whole: neither a module nor `'use strict'`. */
function isSloppy(node: ts.Node): boolean {
  const file = node.getSourceFile();
  const [first] = file.statements;
  const isStrict =
    first &&
    ts.isExpressionStatement(first) &&
    ts.isStringLiteral(first.expression) &&
    first.expression.text === 'use strict';
  // The compiler cannot be asked: it is told that every file is a module.
  const isModule = file.statements.some(
    (each) =>
      ts.isImportDeclaration(each) ||
      ts.isExportDeclaration(each) ||
      ts.isExportAssignment(each) ||
      (ts.canHaveModifiers(each) &&
        ts.getModifiers(each)?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword)),
  );
  return /\.[cm]?jsx?$/.test(file.fileName) && !isModule && !isStrict;
}

/**
 * The functions and the `var` that belong to a block or file, in source order. In JavaScript that
 * is not strict, a function in an inner block also sets the name outside it, when the block runs.
 */
function declaredIn(scope: ts.Node): ts.Declaration[] {
  const found: ts.Declaration[] = [];
  const withVars = holdsVars(scope);
  const withInner = withVars && isSloppy(scope);
  // A list, not recursion, which a deeply nested file would overflow.
  const pending = [scope];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    // The clauses of a `switch` are one block.
    const own = node === scope || (node.parent === scope && ts.isCaseOrDefaultClause(node));
    ts.forEachChild(node, (child) => {
      if ((own || withInner) && ts.isFunctionDeclaration(child)) found.push(child);
      if (withVars) found.push(...givenVars(child));
      if (withVars ? holdsStatements(child) : ts.isCaseOrDefaultClause(child)) pending.push(child);
    });
  }
  return found.sort((a, b) => a.pos - b.pos);
}

/** The block, file, class or object that holds a definition, when it can be defined there again. */
function holderOf(node: ts.Node): ts.Node | undefined {
  if (ts.isFunctionDeclaration(node)) {
    return ts.isCaseOrDefaultClause(node.parent) ? node.parent.parent : node.parent;
  }
  if (ts.isVariableDeclaration(node)) {
    const statement = node.parent.parent;
    return givenVars(statement).includes(node) ? ts.findAncestor(statement, holdsVars) : undefined;
  }
  const { parent } = node;
  if (ts.isObjectLiteralElementLike(node) && ts.isObjectLiteralExpression(parent)) return parent;
  return ts.isClassElement(node) && ts.isClassLike(parent) ? parent : undefined;
}

/** What two definitions in one holder share when the later one takes the place of the other. */
function slotOf(node: ts.Declaration): string | undefined {
  const name = ts.getNameOfDeclaration(node);
  if (!name || !(ts.isMemberName(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name))) {
    return undefined;
  }
  // As for a `var`, a field without a value is not counted.
  if (ts.isPropertyDeclaration(node) && !node.initializer) return undefined;
  // A getter and its setter are two halves of one property.
  const half = ts.isSetAccessor(node) ? 'set' : 'get';
  const isStatic = !!(ts.getCombinedModifierFlags(node) & ts.ModifierFlags.Static);
  return `${half} ${isStatic} ${name.text}`;
}

/** The definitions of each block, file, class or object, by what they define. */
const definitionsOf = new WeakMap<ts.Node, Map<string, ts.Node[]>>();

/**
 * The definitions that share the name and the place of this one, itself included, in source order:
 * the overloads of a function, and any function, `var`, member or property that is defined again.
 */
export function declaredAlike(node: ts.Node): readonly ts.Node[] {
  // A property of an object is also reached by its name.
  const { parent } = node;
  const isName = parent && ts.isObjectLiteralElementLike(parent) && parent.name === node;
  const declared = (isName ? parent : node) as ts.Declaration;
  const holder = holderOf(declared);
  const slot = holder && slotOf(declared);
  if (!holder || slot === undefined) return [node];
  let bySlot = definitionsOf.get(holder);
  if (!bySlot) {
    bySlot = new Map();
    definitionsOf.set(holder, bySlot);
    // Read from the syntax: the compiler keeps an exported function apart from one that is not.
    const all: readonly ts.Declaration[] = ts.isClassLike(holder)
      ? holder.members
      : ts.isObjectLiteralExpression(holder)
        ? holder.properties
        : declaredIn(holder);
    for (const each of all) {
      const its = slotOf(each);
      if (its === undefined) continue;
      const held = bySlot.get(its);
      if (held) held.push(each);
      else bySlot.set(its, [each]);
    }
  }
  return bySlot.get(slot) ?? [node];
}

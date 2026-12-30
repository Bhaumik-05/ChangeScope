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

/** The function declarations of each block or file, by name. */
const functionsOf = new WeakMap<ts.Node, Map<string, ts.FunctionDeclaration[]>>();

/**
 * The function declarations that share the name and the block of this one, itself included, in
 * source order: its overloads, and any function that the block declares again.
 */
export function declaredAlike(node: ts.FunctionDeclaration): readonly ts.FunctionDeclaration[] {
  const { name, parent } = node;
  if (!name) return [node];
  let byName = functionsOf.get(parent);
  if (!byName) {
    byName = new Map();
    functionsOf.set(parent, byName);
    // Read from the syntax: the compiler keeps an exported function apart from one that is not.
    const found = byName;
    ts.forEachChild(parent, (each) => {
      if (!ts.isFunctionDeclaration(each) || !each.name) return;
      const held = found.get(each.name.text);
      if (held) held.push(each);
      else found.set(each.name.text, [each]);
    });
  }
  return byName.get(name.text) ?? [node];
}

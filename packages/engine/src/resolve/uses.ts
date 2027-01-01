import ts from 'typescript';
import { isExportTarget, isRequire, unwrap, wrappers } from './syntax.ts';

/** What is done with a name: it decides the edge type, the rule and the source of the link. */
export type UseKind =
  | 'call'
  | 'new'
  | 'reference'
  | 'jsx'
  /** A name given to `createElement`, which is a JSX tag written as a call. */
  | 'element'
  | 'lazy-import'
  | 'extends'
  | 'implements';

export interface Use {
  kind: UseKind;
  /** The code that is the evidence. */
  at: ts.Node;
  targetId: string;
  /** The name that leads to the target. */
  name?: ts.Node;
  /** The declaration that is the source, wherever the use is written. */
  declaring?: ts.Declaration;
}

/** The entity that a name stands for, as a type or as a value; nothing when there is no one. */
export type Find = (name: ts.Node, asType: boolean) => string | undefined;

/** Why a use is reported as unresolved. */
export interface Missing {
  reason: 'no-entity' | 'unknown-export' | 'ambiguous';
  candidates: string[];
}

/** What to report for a name that `find` gives nothing for, when there is something. */
export type Explain = (name: ts.Node) => Missing | undefined;

export interface Uses {
  uses: Use[];
  unlinked: Unlinked[];
  /** The uses that are reported and not linked. */
  missing: (Omit<Use, 'targetId'> & Missing)[];
}

/** A call or a component tag that leads to no entity. */
export interface Unlinked {
  callee: ts.Expression;
  at: ts.Node;
  tag?: boolean;
}

/** A name, or a chain of names such as `a.b.c`: nothing in it is run. */
function isNameChain(node: ts.Node): boolean {
  let current = node;
  while (ts.isPropertyAccessExpression(current)) current = current.expression;
  return ts.isIdentifier(current) || current.kind === ts.SyntaxKind.ThisKeyword;
}

/**
 * What an export statement holds besides the names that it exports: exporting a name is no use of
 * it (F04 spec, "Which edge").
 */
function besidesExported(written: ts.Expression): ts.Node[] {
  const value = unwrap(written);
  if (ts.isIdentifier(value)) return [];
  if (ts.isCallExpression(value) && wrappers.has(value.expression.getText())) {
    const [first, ...rest] = value.arguments;
    return first ? [...besidesExported(first), ...rest] : [];
  }
  if (!ts.isObjectLiteralExpression(value)) return [value];
  return value.properties.filter((property) => {
    if (ts.isShorthandPropertyAssignment(property)) return false;
    return !(ts.isPropertyAssignment(property) && ts.isIdentifier(unwrap(property.initializer)));
  });
}

/** Whether an identifier only names what is declared, or a property of something. */
function isName(node: ts.Identifier): boolean {
  const parent = node.parent as { name?: ts.Node; propertyName?: ts.Node };
  return parent.name === node || parent.propertyName === node;
}

const elementCalls = new Set(['createElement', 'React.createElement']);
const lazyCalls = new Set(['lazy', 'React.lazy']);

/** The `m` of `lazy(() => import('m'))`. */
function lazilyImported(node: ts.CallExpression): ts.StringLiteralLike | undefined {
  const [load] = node.arguments;
  if (!load || !ts.isArrowFunction(load) || ts.isBlock(load.body)) return undefined;
  const loaded = unwrap(load.body);
  if (!ts.isCallExpression(loaded)) return undefined;
  if (loaded.expression.kind !== ts.SyntaxKind.ImportKeyword) return undefined;
  const [specifier] = loaded.arguments;
  return specifier && ts.isStringLiteralLike(specifier) ? specifier : undefined;
}

/** Every use of an entity that is written in a file. */
export function usesIn(
  file: ts.SourceFile,
  find: Find,
  explain: Explain,
  entityOf: (node: ts.Node) => string | undefined,
): Uses {
  /** `x.f` in `x.f = function …`, where it is the name of the function, not a use of `x`. */
  const isDeclared = (left: ts.Expression) =>
    ts.isPropertyAccessExpression(left) &&
    ts.isIdentifier(left.expression) &&
    entityOf(left.name) !== undefined;

  const uses: Use[] = [];
  const missing: Uses['missing'] = [];
  const unlinked: Unlinked[] = [];
  // A list, not recursion, which a deeply nested file would overflow.
  const pending: ts.Node[] = [file];
  const visit = (...nodes: readonly (ts.Node | undefined)[]) => {
    for (const node of nodes) if (node) pending.push(node);
  };
  const visitChildren = (node: ts.Node) => {
    ts.forEachChild(node, (child) => visit(child));
  };

  /**
   * Notes a use of the name that `node` writes, or of what the module that it names or requires
   * exports; false when it leads to no declaration that a link or a report is made of.
   */
  function use(
    kind: UseKind,
    node: ts.Node,
    at = node,
    asType = false,
    declaring?: ts.Declaration,
  ) {
    let name: ts.Node | undefined;
    if (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) name = node;
    else if (ts.isPropertyAccessExpression(node)) name = node.name;
    else if (ts.isQualifiedName(node)) name = node.right;
    else if (ts.isImportTypeNode(node) || isRequire(node)) name = node;
    const targetId = name && find(name, asType);
    const found = { kind, at, ...(declaring && { declaring }) };
    if (name && targetId !== undefined) uses.push({ ...found, targetId, name });
    else {
      const report = name && explain(name);
      if (!report) return false;
      missing.push({ ...found, ...report });
    }
    // What is read before the name can still run something, such as `make().run`.
    if (ts.isPropertyAccessExpression(node) && !isNameChain(node.expression)) {
      visit(node.expression);
    }
    return true;
  }

  function call(node: ts.CallExpression | ts.NewExpression | ts.TaggedTemplateExpression) {
    const written = ts.isTaggedTemplateExpression(node) ? node.tag : node.expression;
    const callee = unwrap(written);
    const loads =
      callee.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(callee) && callee.text === 'require');
    let args: readonly ts.Node[] = ts.isTaggedTemplateExpression(node)
      ? [node.template]
      : (node.arguments ?? []);
    visit(...(node.typeArguments ?? []));
    const known = !loads && use(ts.isNewExpression(node) ? 'new' : 'call', callee, node);
    // A function of the project with one of these names is only what it is: a function.
    if (!known && ts.isCallExpression(node)) {
      const [first, ...rest] = args;
      if (elementCalls.has(callee.getText()) && first && use('element', first)) args = rest;
      const lazy = lazyCalls.has(callee.getText()) ? lazilyImported(node) : undefined;
      const binding = node.parent;
      if (lazy && ts.isVariableDeclaration(binding)) {
        use('lazy-import', lazy, node, false, binding);
      }
    }
    visit(...args);
    if (!known && !loads) {
      unlinked.push({ callee, at: node });
      visit(callee);
    }
  }

  function heritage(clause: ts.HeritageClause) {
    const declaring = clause.parent as ts.ClassLikeDeclaration | ts.InterfaceDeclaration;
    const extending = clause.token === ts.SyntaxKind.ExtendsKeyword;
    const asType = !extending || ts.isInterfaceDeclaration(declaring);
    for (const type of clause.types) {
      const kind = extending ? 'extends' : 'implements';
      if (!use(kind, type.expression, type.expression, asType, declaring)) visit(type.expression);
      visit(...(type.typeArguments ?? []));
    }
  }

  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (
      ts.isImportDeclaration(node) ||
      ts.isImportEqualsDeclaration(node) ||
      ts.isExportDeclaration(node) ||
      ts.isJsxClosingElement(node)
    ) {
      continue;
    }
    if (ts.isExportAssignment(node)) {
      visit(...besidesExported(node.expression));
    } else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      isExportTarget(node.left)
    ) {
      visit(...besidesExported(node.right));
    } else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      isDeclared(node.left)
    ) {
      visit(node.right);
    } else if (
      ts.isCallExpression(node) ||
      ts.isNewExpression(node) ||
      ts.isTaggedTemplateExpression(node)
    ) {
      call(node);
    } else if (ts.isHeritageClause(node)) {
      heritage(node);
    } else if (ts.isTypeReferenceNode(node)) {
      if (!use('reference', node.typeName, node.typeName, true)) visit(node.typeName);
      visit(...(node.typeArguments ?? []));
    } else if (ts.isImportTypeNode(node)) {
      // Without a name after it, `import('m')` is the module, which is no entity.
      if (node.qualifier) use('reference', node, node, true);
      visit(...(node.typeArguments ?? []));
    } else if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName;
      // A tag such as `div` is the browser's own.
      const intrinsic = ts.isIdentifier(tag) && /^[a-z]/.test(tag.text);
      if (!intrinsic && !use('jsx', tag, node)) {
        unlinked.push({ callee: tag as ts.Expression, at: node, tag: true });
        visit(tag);
      }
      visit(node.attributes);
    } else if (ts.isPropertyAccessExpression(node)) {
      if (!use('reference', node)) visit(node.expression);
    } else if (ts.isQualifiedName(node)) {
      if (!use('reference', node, node, true)) visit(node.left);
    } else if (ts.isShorthandPropertyAssignment(node)) {
      use('reference', node.name);
      visit(node.objectAssignmentInitializer);
    } else if (ts.isIdentifier(node)) {
      if (!isName(node)) use('reference', node);
    } else {
      visitChildren(node);
    }
  }
  return { uses, unlinked, missing };
}

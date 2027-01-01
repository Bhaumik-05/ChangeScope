import ts from 'typescript';
import { unwrap } from './syntax.ts';

type Assignment = ts.BinaryExpression;

/** What is written as `owner.name = value`. */
export interface PropertySet {
  owner: ts.Expression;
  /** Where the name is written, which is where F03 records a function that is set. */
  name: ts.Node;
  value: ts.Expression;
  /** `for-good`: by a statement of the file itself. `block`, `function`: in one, which may not run. */
  when: 'for-good' | 'block' | 'function';
}

/** Every `a = …` of these files. A list, not recursion, which a deeply nested file would overflow. */
export function assignmentsIn(files: readonly ts.SourceFile[]): Assignment[] {
  const found: Assignment[] = [];
  const pending: ts.Node[] = [...files].reverse();
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    ts.forEachChild(node, (child) => {
      pending.push(child);
    });
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      found.push(node);
    }
  }
  return found;
}

function whenSet(assignment: Assignment): PropertySet['when'] {
  const { parent } = assignment;
  if (ts.isExpressionStatement(parent) && ts.isSourceFile(parent.parent)) return 'for-good';
  return ts.findAncestor(assignment, ts.isFunctionLike) ? 'function' : 'block';
}

/** What these assignments set by name: the properties, and the variables, each by its name. */
export function setsByName(assignments: readonly Assignment[]) {
  const properties = new Map<string, PropertySet[]>();
  const variables = new Map<string, ts.Identifier[]>();
  const add = <T>(to: Map<string, T[]>, name: string, each: T) => {
    const held = to.get(name);
    if (held) held.push(each);
    else to.set(name, [each]);
  };
  for (const assignment of assignments) {
    const { left, right: value } = assignment;
    if (ts.isIdentifier(left)) add(variables, left.text, left);
    const name = ts.isPropertyAccessExpression(left)
      ? left.name
      : ts.isElementAccessExpression(left) && ts.isStringLiteralLike(left.argumentExpression)
        ? left.argumentExpression
        : undefined;
    if (!name) continue;
    const { expression: owner } = left as ts.PropertyAccessExpression | ts.ElementAccessExpression;
    add(properties, name.text, { owner: unwrap(owner), name, value, when: whenSet(assignment) });
  }
  return { properties, variables };
}

/** Whether a declaration is `const x = {…}` at the top level of its file. */
export function holdsObject(node: ts.Node): node is ts.VariableDeclaration {
  if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name) || !node.initializer) {
    return false;
  }
  const statement = node.parent.parent;
  return (
    ts.isVariableStatement(statement) &&
    ts.isSourceFile(statement.parent) &&
    ts.isObjectLiteralExpression(unwrap(node.initializer))
  );
}

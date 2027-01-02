import ts from 'typescript';
import type { ScriptContext } from '../context.ts';
import { isExportTarget, isInherited, unwrap } from '../syntax.ts';

/** A schema or a model of a file. */
export interface Definition {
  /** The expression that makes it, with the `mongoose.models.Name ||` before it. */
  made: ts.Expression;
  /** The module-level variable that holds it, when one does. */
  variable?: ts.VariableDeclaration;
  name: string;
  qualifiedName: string;
  exported: boolean;
  /** Missing for a schema. */
  model?: {
    registeredName: string;
    /** The registered name, when it can be read: only then a lookup can find the model. */
    lookupName?: string;
    /** The second argument of the `model` call. */
    schema: ts.Expression;
    /** The schema that is made for this model: in that argument, or in a `const` that it names. */
    own?: ts.Expression;
  };
}

/** The variables of the statements of a file and of its namespaces, which F03 makes entities of. */
function moduleVariables(file: ts.SourceFile): ts.VariableDeclaration[] {
  const found: ts.VariableDeclaration[] = [];
  const pending: ts.Node[] = [...file.statements];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (ts.isVariableStatement(node)) found.push(...node.declarationList.declarations);
    else if (ts.isModuleDeclaration(node) && node.body) pending.push(node.body);
    else if (ts.isModuleBlock(node)) pending.push(...node.statements);
  }
  return found;
}

/** A model that is taken by its registered name: `model('Name')` or `models.Name`. */
export interface Lookup {
  at: ts.Expression;
  /** Missing when it cannot be read. */
  name?: string;
}

const isAssignment = (node: ts.Node): node is ts.BinaryExpression =>
  ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken;

/** Whether an expression is what an assignment sets. */
const isAssigned = (node: ts.Expression) => isAssignment(node.parent) && node.parent.left === node;

/** What a variable is given: in `const x = module.exports = …`, what both are. */
function givenTo(initializer: ts.Expression): ts.Expression {
  let given = unwrap(initializer);
  while (isAssignment(given) && isExportTarget(given.left)) given = unwrap(given.right);
  return given;
}

/** The name that a module exports an expression by, when it does so itself; `default` for whole. */
function exportedAs(made: ts.Expression): string | undefined {
  let value: ts.Node = made;
  let name: string | undefined;
  for (let node = made.parent; ; value = node, node = node.parent) {
    if (ts.isExpression(node) && unwrap(node) !== node) continue;
    if (ts.isExportAssignment(node)) return name ?? 'default';
    if (isAssignment(node) && node.right === value && isExportTarget(node.left)) {
      const atTop = ts.isExpressionStatement(node.parent) && ts.isSourceFile(node.parent.parent);
      const whole = node.left.getText() === 'module.exports';
      return atTop ? (name ?? (whole ? 'default' : node.left.name.text)) : undefined;
    }
    if (ts.isPropertyAssignment(node)) name = node.name.getText();
    else if (!ts.isObjectLiteralExpression(node)) return undefined;
  }
}

/** The function around a node. */
function functionAround(node: ts.Node): ts.Node | undefined {
  let around = node.parent;
  while (around && !ts.isFunctionLike(around)) around = around.parent;
  return around;
}

const either = new Set([ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken]);

/** Finds the schemas and models of Mongoose (F11 spec, "MongoDB: entities"). */
export function mongooseDefinitions(context: ScriptContext) {
  const { sources, follow, packageMember, staticText, entityOf, byId } = context;

  /** Whether an expression leads to this member of `mongoose`. */
  function isMongoose(expression: ts.Expression, name: string): boolean {
    const found = packageMember(expression);
    return found?.specifier === 'mongoose' && found.names.join('.') === name;
  }

  /** Whether an expression leads to what `mongoose.createConnection()` returned. */
  function isConnection(expression: ts.Expression): boolean {
    let written = unwrap(expression);
    for (let steps = 0; steps < 10; steps += 1) {
      if (ts.isCallExpression(written)) return isMongoose(written.expression, 'createConnection');
      const value = follow.evaluate(written);
      if (!value || 'module' in value || value.node === written) return false;
      const { node } = value;
      const holds = ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node);
      if (ts.isVariableDeclaration(node) && follow.isSetAgain(node)) return false;
      const next = holds ? node.initializer : node;
      if (!next || !ts.isExpression(next)) return false;
      written = unwrap(next);
    }
    return false;
  }

  /** Whether an expression is this member of `mongoose` or of a connection. */
  const isMember = (expression: ts.Expression, name: string) => {
    const written = unwrap(expression);
    return (
      isMongoose(written, name) ||
      (ts.isPropertyAccessExpression(written) &&
        written.name.text === name &&
        isConnection(written.expression))
    );
  };

  function isSchema(expression: ts.Expression): boolean {
    const made = unwrap(expression);
    return (
      (ts.isNewExpression(made) || ts.isCallExpression(made)) &&
      isMongoose(made.expression, 'Schema')
    );
  }

  /** Whether an expression is `mongoose.models.Name`, for the name that `named` writes. */
  function isRegistered(expression: ts.Expression, named: ts.Expression): boolean {
    const read = unwrap(expression);
    if (ts.isPropertyAccessExpression(read)) {
      return staticText(named) === read.name.text && isMember(read.expression, 'models');
    }
    if (!ts.isElementAccessExpression(read)) return false;
    const key = read.argumentExpression;
    const same =
      ts.isStringLiteralLike(key) && ts.isStringLiteralLike(named)
        ? key.text === named.text
        : key.getText() === named.getText();
    return same && isMember(read.expression, 'models');
  }

  /** The arguments of `model('Name', schema)`, also after `mongoose.models.Name ||`. */
  function modelArguments(expression: ts.Expression): [ts.Expression, ts.Expression] | undefined {
    const written = unwrap(expression);
    if (ts.isBinaryExpression(written) && either.has(written.operatorToken.kind)) {
      const found = modelArguments(written.right);
      return found && isRegistered(written.left, found[0]) ? found : undefined;
    }
    if (!ts.isCallExpression(written)) return undefined;
    const [name, schema] = written.arguments;
    // Without a schema it is a lookup.
    if (!name || !schema || schema.getText() === 'undefined') return undefined;
    return isMember(written.expression, 'model') ? [name, schema] : undefined;
  }

  /** The schema that the argument of a `model` call makes, or the local `const` that it names. */
  function ownSchema(argument: ts.Expression): ts.Expression | undefined {
    const written = unwrap(argument);
    if (isSchema(written)) return written;
    if (!ts.isIdentifier(written)) return undefined;
    const [declaration, another] = follow.symbolOf(written)?.declarations ?? [];
    if (!declaration || another || !ts.isVariableDeclaration(declaration)) return undefined;
    const { initializer, name } = declaration;
    if (!initializer || !ts.isIdentifier(name)) return undefined;
    if (!(ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const)) return undefined;
    const around = functionAround(declaration);
    const isLocal = around !== undefined && around === functionAround(written);
    return isLocal && isSchema(initializer) ? unwrap(initializer) : undefined;
  }

  /** The model that an expression makes. */
  function modelOf(made: ts.Expression, name: string, held: Partial<Definition>): Definition[] {
    const given = modelArguments(made);
    if (!given) return [];
    const [registered, schema] = given;
    const lookupName = staticText(registered);
    const written = lookupName ?? '';
    if (!(name || written)) return [];
    const own = ownSchema(schema);
    const registeredName = written || name;
    const model = {
      made,
      name: name || written,
      qualifiedName: name || written,
      exported: exportedAs(made) !== undefined,
      ...held,
      model: { registeredName, schema, ...(own && { own }), ...(written && { lookupName }) },
    };
    return [model];
  }

  /** The schemas that models make: one for each place, named after the first model there. */
  function ownSchemas(definitions: readonly Definition[]): Definition[] {
    const schemas = new Map<ts.Expression, Definition>();
    const inOrder = [...definitions].sort((a, b) => a.made.getStart() - b.made.getStart());
    for (const { name, qualifiedName, model } of inOrder) {
      if (!model?.own || schemas.has(model.own)) continue;
      schemas.set(model.own, {
        made: model.own,
        name: `${name}.schema`,
        qualifiedName: `${qualifiedName}.schema`,
        exported: false,
      });
    }
    return [...schemas.values()];
  }

  /** The lookup that an expression is. */
  function lookupOf(node: ts.Node, hasModels: boolean): Lookup | undefined {
    const named = (at: ts.Expression, key: ts.Expression): Lookup => {
      const name = staticText(key);
      return { at, ...(name !== undefined && { name }) };
    };
    if (ts.isCallExpression(node)) {
      const [name, schema] = node.arguments;
      const only = name && (!schema || schema.getText() === 'undefined');
      return only && isMember(node.expression, 'model') ? named(node, name) : undefined;
    }
    if (!hasModels) return undefined;
    if (ts.isElementAccessExpression(node)) {
      return isMember(node.expression, 'models') ? named(node, node.argumentExpression) : undefined;
    }
    if (!ts.isPropertyAccessExpression(node) || isInherited(node.name)) return undefined;
    return isMember(node.expression, 'models') ? { at: node, name: node.name.text } : undefined;
  }

  /** The lookups of a file, without the `models.Name ||` of a definition. */
  function lookupsIn(path: string, definitions: readonly Definition[]): Lookup[] {
    const file = sources.sourceFile(path);
    if (!file) return [];
    const checks = new Set(
      definitions.flatMap(({ made }) => (ts.isBinaryExpression(made) ? [unwrap(made.left)] : [])),
    );
    // Following each member of each file would be slow, and few files read `models`.
    const hasModels = file.text.includes('models');
    const found: Lookup[] = [];
    const pending: ts.Node[] = [file];
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      const lookup = lookupOf(node, hasModels);
      const isChanged =
        ts.isDeleteExpression(node.parent ?? file) || (lookup && isAssigned(lookup.at));
      if (lookup && !checks.has(lookup.at) && !isChanged) found.push(lookup);
      ts.forEachChild(node, (child) => {
        pending.push(child);
      });
    }
    return found;
  }

  function definitionsIn(path: string): Definition[] {
    const file = sources.sourceFile(path);
    if (!file) return [];
    const found: Definition[] = [];
    /** What is found already, in which only other models are looked for. */
    const known = new Set<ts.Node>();
    const add = (definitions: Definition[]) => {
      found.push(...definitions);
      for (const { made, model } of definitions) {
        known.add(made);
        if (model && ts.isBinaryExpression(made)) known.add(unwrap(made.right));
      }
    };

    for (const variable of moduleVariables(file)) {
      if (!variable.initializer || !ts.isIdentifier(variable.name)) continue;
      const entity = byId.get(entityOf(variable) ?? '');
      if (entity?.kind !== 'variable') continue;
      const { name, qualifiedName, exported } = entity;
      const made = givenTo(variable.initializer);
      const held = { variable, qualifiedName, exported };
      add(isSchema(made) ? [{ made, name, ...held }] : modelOf(made, name, held));
    }

    // A list, not recursion, which a deeply nested file would overflow.
    const pending: ts.Node[] = [file];
    for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
      const isLogical = ts.isBinaryExpression(node) && either.has(node.operatorToken.kind);
      if (!known.has(node) && (isLogical || ts.isCallExpression(node))) {
        add(modelOf(node as ts.Expression, '', {}));
      }
      if (
        !known.has(node) &&
        (ts.isNewExpression(node) || ts.isCallExpression(node)) &&
        exportedAs(node) === 'default' &&
        isSchema(node)
      ) {
        add([{ made: node, name: 'default', qualifiedName: 'default', exported: true }]);
      }
      ts.forEachChild(node, (child) => {
        pending.push(child);
      });
    }
    return [...found, ...ownSchemas(found)];
  }

  return { definitionsIn, lookupsIn };
}

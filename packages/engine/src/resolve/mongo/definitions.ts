import type { Entity } from '@cs/contracts';
import ts from 'typescript';
import type { ScriptContext } from '../context.ts';
import { unwrap } from '../syntax.ts';

/** A module-level variable that holds a schema or a model. */
export interface Definition {
  /** The variable that F03 made of it. */
  entity: Entity;
  /** Missing for a schema. */
  model?: {
    registeredName: string;
    /** The second argument of the `model` call. */
    schema: ts.Expression;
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

const either = new Set([ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken]);

/** Finds the schemas and models of Mongoose (F11 spec, "MongoDB: entities"). */
export function mongooseDefinitions(context: ScriptContext) {
  const { sources, follow, packageMember, entityOf, byId } = context;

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
      const same = ts.isStringLiteralLike(named) && named.text === read.name.text;
      return same && isMember(read.expression, 'models');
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
    return name && schema && isMember(written.expression, 'model') ? [name, schema] : undefined;
  }

  return (path: string): Definition[] => {
    const file = sources.sourceFile(path);
    return (file ? moduleVariables(file) : []).flatMap((variable): Definition[] => {
      const { initializer } = variable;
      if (!initializer || !ts.isIdentifier(variable.name)) return [];
      const entity = byId.get(entityOf(variable) ?? '');
      if (entity?.kind !== 'variable') return [];
      if (isSchema(initializer)) return [{ entity }];
      const model = modelArguments(initializer);
      if (!model) return [];
      const [name, schema] = model;
      const written = ts.isStringLiteralLike(name) ? name.text : '';
      return [{ entity, model: { registeredName: written || entity.name, schema } }];
    });
  };
}

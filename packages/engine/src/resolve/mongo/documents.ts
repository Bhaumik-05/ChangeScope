import ts from 'typescript';
import type { ScriptContext } from '../context.ts';
import { unwrap } from '../syntax.ts';
import type { Definition, Lookup } from './definitions.ts';
import type { targetFollower } from './operations.ts';

/** The operations that write a document. */
export const documentWrites = new Set(['save', 'deleteOne', 'remove', 'updateOne', 'replaceOne']);

/** The operations that give one document. */
const givesOne = new Set(
  [
    'findOne findById findOneAndUpdate findOneAndReplace findOneAndDelete findOneAndRemove',
    'findByIdAndUpdate findByIdAndDelete findByIdAndRemove',
  ].flatMap((names) => names.split(' ')),
);
/** What can follow such a query without changing that it gives a document. */
const keepsOne = new Set('populate select sort session orFail setOptions exec'.split(' '));

/** Finds the model whose document an expression is (F11 spec, "Documents"). */
export function documentFollower(
  { follow }: ScriptContext,
  targetOf: ReturnType<typeof targetFollower>,
) {
  /** The model of `new Order()`, `Order.create({})` or a query for one document. */
  function madeBy(value: ts.Expression): Definition | Lookup | undefined {
    let made = unwrap(value);
    if (ts.isNewExpression(made)) return targetOf(made.expression);
    for (let isQuery = false; ts.isCallExpression(made); isQuery = true) {
      const callee = unwrap(made.expression);
      if (!ts.isPropertyAccessExpression(callee)) return undefined;
      const { text } = callee.name;
      if (givesOne.has(text)) return targetOf(callee.expression);
      if (text === 'create' && !isQuery) {
        const [given] = made.arguments;
        // A list of documents gives a list.
        const isOne = given && !ts.isArrayLiteralExpression(unwrap(given));
        return isOne ? targetOf(callee.expression) : undefined;
      }
      if (!keepsOne.has(text)) return undefined;
      made = unwrap(callee.expression);
    }
    return undefined;
  }

  return (expression: ts.Expression): Definition | Lookup | undefined => {
    const written = unwrap(expression);
    if (!ts.isIdentifier(written)) return madeBy(written);
    const [value, another] = follow.named(written, false);
    if (!value || another || !('node' in value)) return undefined;
    const { node } = value;
    if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name) || !node.initializer) {
      return undefined;
    }
    const isLocal = !ts.isSourceFile(node.parent.parent.parent);
    return isLocal && !follow.isSetAgain(node) ? madeBy(node.initializer) : undefined;
  };
}

import ts from 'typescript';
import type { ScriptContext } from '../context.ts';
import { unwrap } from '../syntax.ts';
import type { Definition, Lookup } from './definitions.ts';
import { type documentFollower, documentWrites } from './documents.ts';

const reads = new Set(
  'find findOne findById count countDocuments estimatedDocumentCount distinct exists aggregate where watch'.split(
    ' ',
  ),
);
const writes = new Set(
  [
    'create insertOne insertMany insert save bulkSave bulkWrite update updateOne updateMany',
    'replaceOne deleteOne deleteMany remove findOneAndUpdate findOneAndReplace findOneAndDelete',
    'findOneAndRemove findByIdAndUpdate findByIdAndDelete findByIdAndRemove',
  ].flatMap((names) => names.split(' ')),
);

/** A read or write of a model. */
export interface Operation {
  type: 'READS' | 'WRITES';
  call: ts.CallExpression;
  /** What leads to the model; missing when the call is made on a document of it. */
  on?: ts.Expression;
  target: Definition | Lookup;
}

/** Whether a pipeline has a literal stage that writes its result to a collection. */
function writesOut(pipeline: ts.Expression | undefined): boolean {
  const stages = pipeline && unwrap(pipeline);
  return (
    !!stages &&
    ts.isArrayLiteralExpression(stages) &&
    stages.elements.some((stage) => {
      const written = unwrap(stage);
      return (
        ts.isObjectLiteralExpression(written) &&
        written.properties.some(
          ({ name }) => name && 'text' in name && (name.text === '$out' || name.text === '$merge'),
        )
      );
    })
  );
}

/**
 * Finds the definition or the lookup that an expression leads to, through constants and members of
 * objects.
 */
export function targetFollower(
  { follow }: ScriptContext,
  definitions: Iterable<Definition>,
  lookups: Iterable<Lookup>,
) {
  const held = new Map<ts.Node, Definition | Lookup>();
  for (const each of definitions) held.set(each.variable ?? each.made, each);
  for (const each of lookups) held.set(each.at, each);

  return (expression: ts.Node): Definition | Lookup | undefined => {
    if (!ts.isExpression(expression)) return undefined;
    let written = unwrap(expression);
    for (let steps = 0; steps < 10; steps += 1) {
      const here = held.get(written);
      if (here) return here;
      // What can be several things is none.
      if (ts.isIdentifier(written) && follow.named(written, false).length > 1) return undefined;
      let value = follow.evaluate(written);
      if (value && 'module' in value) {
        const [whole, another] = follow.wholesOf(value.module);
        value = another ? undefined : whole;
      }
      if (value && 'node' in value && ts.isBindingElement(value.node)) {
        value = takenBy(value.node);
      }
      if (!value || 'module' in value) return undefined;
      const { node } = value;
      if (ts.isVariableDeclaration(node) && follow.isSetAgain(node)) return undefined;
      const found = held.get(node);
      if (found) return found;
      const holds = ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node);
      const next = holds ? node.initializer : node;
      if (!next || !ts.isExpression(next)) return undefined;
      const made = unwrap(next);
      if (made === written) return undefined;
      written = made;
    }
    return undefined;
  };

  /** What `const { a } = b` takes from `b`. */
  function takenBy(element: ts.BindingElement) {
    const key = element.propertyName ?? element.name;
    const holder = element.parent.parent;
    if (element.initializer || element.dotDotDotToken || follow.isSetAgain(element))
      return undefined;
    if (!ts.isObjectBindingPattern(element.parent) || !ts.isIdentifier(key)) return undefined;
    if (!ts.isVariableDeclaration(holder) || !holder.initializer) return undefined;
    const whole = follow.evaluate(holder.initializer);
    return whole && follow.member(whole, key.text);
  }
}

/** The reads and writes of models that are written in a file (F11 spec, "MongoDB: links"). */
export function operationsIn(
  file: ts.SourceFile,
  targetOf: ReturnType<typeof targetFollower>,
  documentOf: ReturnType<typeof documentFollower>,
): Operation[] {
  const found: Operation[] = [];
  // A list, not recursion, which a deeply nested file would overflow.
  const pending: ts.Node[] = [file];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    ts.forEachChild(node, (child) => {
      pending.push(child);
    });
    if (!ts.isCallExpression(node)) continue;
    const callee = unwrap(node.expression);
    if (!ts.isPropertyAccessExpression(callee)) continue;
    const { text } = callee.name;
    const writing = writes.has(text) || (text === 'aggregate' && writesOut(node.arguments[0]));
    if (!writing && !reads.has(text)) continue;
    let on = unwrap(callee.expression);
    if (ts.isPropertyAccessExpression(on) && on.name.text === 'collection') {
      on = unwrap(on.expression);
    }
    const target = targetOf(on);
    if (target && ('at' in target || target.model)) {
      found.push({ type: writing ? 'WRITES' : 'READS', call: node, on, target });
    } else if (!target && documentWrites.has(text)) {
      const model = documentOf(callee.expression);
      if (model && ('at' in model || model.model))
        found.push({ type: 'WRITES', call: node, target: model });
    }
  }
  return found;
}

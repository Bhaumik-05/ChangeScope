import ts from 'typescript';
import { bindingFollower } from '../bindings.ts';
import type { ScriptContext } from '../context.ts';
import { unwrap } from '../syntax.ts';
import type { Definition, Lookup } from './definitions.ts';
import { type documentFollower, documentWrites } from './documents.ts';
import type { Collection } from './driver.ts';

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

/** A read or write of a model or a collection. */
export type Operation = { type: 'READS' | 'WRITES'; call: ts.CallExpression } & (
  | OnModel
  | { collection: Collection }
);

interface OnModel {
  /** What leads to the model; missing when the call is made on a document of it. */
  on?: ts.Expression;
  target: Definition | Lookup;
}

const isModel = (target: Definition | Lookup) => 'at' in target || !!target.model;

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
  context: ScriptContext,
  definitions: Iterable<Definition>,
  lookups: Iterable<Lookup>,
) {
  const stepFrom = bindingFollower(context);
  const held = new Map<ts.Node, Definition | Lookup>();
  for (const each of definitions) held.set(each.variable ?? each.made, each);
  for (const each of lookups) held.set(each.at, each);

  return (expression: ts.Node): Definition | Lookup | undefined => {
    if (!ts.isExpression(expression)) return undefined;
    let written = unwrap(expression);
    for (let steps = 0; steps < 10; steps += 1) {
      const here = held.get(written);
      if (here) return here;
      const step = stepFrom(written);
      const found = step && held.get(step.node);
      if (found || !step?.next) return found;
      written = step.next;
    }
    return undefined;
  };
}

/** The reads and writes of models and collections that are written in a file (F11 spec, "MongoDB: links"). */
export function operationsIn(
  file: ts.SourceFile,
  targetOf: ReturnType<typeof targetFollower>,
  documentOf: ReturnType<typeof documentFollower>,
  collectionOf: (expression: ts.Expression) => Collection | undefined,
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
    const type = writing ? 'WRITES' : 'READS';
    const target = targetOf(on);
    if (target) {
      if (isModel(target)) found.push({ type, call: node, on, target });
      continue;
    }
    const held = documentWrites.has(text) ? documentOf(callee.expression) : undefined;
    const collection = held ? undefined : collectionOf(callee.expression);
    if (held && isModel(held)) found.push({ type, call: node, target: held });
    else if (collection) found.push({ type, call: node, collection });
  }
  return found;
}

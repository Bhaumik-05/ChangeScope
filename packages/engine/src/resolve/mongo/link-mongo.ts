import type { Dependency, Entity, Range, UnresolvedReference } from '@cs/contracts';
import ts from 'typescript';
import type { Parsers } from '../../parse/grammars.ts';
import { offsetReader } from '../../parse/positions.ts';
import type { Addition } from '../../parse/types.ts';
import type { Edits, UseOfLink } from '../../pipelines/stages.ts';
import type { ScriptContext, ScriptStep } from '../context.ts';
import { newOwners } from '../owner.ts';
import { fileReader, type ReadAgain } from '../read-again.ts';
import { isRequire, unwrap } from '../syntax.ts';
import { type Definition, mongooseDefinitions } from './definitions.ts';

/** What F03 is to make of a definition. */
function additionOf(definition: Definition): Addition {
  const { made, variable, name, qualifiedName, exported, model } = definition;
  const as = model
    ? {
        kind: 'model' as const,
        details: { type: 'data-access' as const, modelOrCollection: model.registeredName },
      }
    : { kind: 'schema' as const };
  if (variable) return { ...as, declaredAt: variable.name.getStart() };
  return { ...as, name, qualifiedName, exported, start: made.getStart(), end: made.getEnd() };
}

/** Finds the innermost node that is written at exactly a range. */
function nodeFinder({ sources }: ScriptContext) {
  const readers = new Map<string, ReturnType<typeof offsetReader>>();
  return (path: string, range: Range): ts.Node | undefined => {
    const file = sources.sourceFile(path);
    if (!file) return undefined;
    const offsetAt = readers.get(path) ?? offsetReader(file.text);
    readers.set(path, offsetAt);
    const start = offsetAt(range.startLine, range.startColumn);
    const end = offsetAt(range.endLine, range.endColumn);
    let node: ts.Node = file;
    for (let inner: ts.Node | undefined = file; inner; ) {
      node = inner;
      inner = ts.forEachChild(node, (child) =>
        child.pos <= start && end <= child.end ? child : undefined,
      );
    }
    return node.getStart(file) === start && node.end === end ? node : undefined;
  };
}

/** What is called in `f()`, `new C()` and a tagged template; nothing for `require('m')`. */
function calledIn(node: ts.Node): ts.Expression | undefined {
  if (ts.isTaggedTemplateExpression(node)) return node.tag;
  const calls = ts.isNewExpression(node) || (ts.isCallExpression(node) && !isRequire(node));
  return calls ? node.expression : undefined;
}

/** The type and rule that F04 gives a use like this one (F04 spec, "Which edge"). */
function edgeOf(node: ts.Node): Pick<Dependency, 'type' | 'rule'> {
  if (calledIn(node)) return { type: 'CALLS', rule: ts.isNewExpression(node) ? 'new' : 'call' };
  const clause = ts.isExpressionWithTypeArguments(node.parent) && node.parent.parent;
  if (!clause || !ts.isHeritageClause(clause)) return { type: 'REFERENCES', rule: 'reference' };
  const extending = clause.token === ts.SyntaxKind.ExtendsKeyword;
  return { type: 'REFERENCES', rule: extending ? 'extends' : 'implements' };
}

/** Finds the definition without a variable that a name or expression leads to. */
function definitionFollower({ follow }: ScriptContext, definitions: Iterable<Definition>) {
  const madeBy = new Map<ts.Node, Definition>();
  for (const each of definitions) if (!each.variable) madeBy.set(each.made, each);

  return (written: ts.Node): Definition | undefined => {
    if (!ts.isExpression(written)) return undefined;
    const name = unwrap(written);
    // What can be several things is none.
    if (ts.isIdentifier(name) && follow.named(name, false).length > 1) return undefined;
    let value = follow.evaluate(name);
    if (value && 'module' in value) {
      const [whole, another] = follow.wholesOf(value.module);
      value = another ? undefined : whole;
    }
    if (!value || 'module' in value) return undefined;
    const { node } = value;
    const made = ts.isPropertyAssignment(node) ? node.initializer : node;
    return ts.isExpression(made) ? madeBy.get(unwrap(made)) : undefined;
  };
}

/** The Mongoose schemas and models of one revision, and their links (FR-12). */
export const linkMongo =
  (parsers: Parsers): ScriptStep =>
  (context, input) => {
    const { files, byId, rangeOf, attempt } = context;
    const definitionsOf = mongooseDefinitions(context);
    const readAgain = fileReader(input, parsers);
    const at = (path: string, range: Range) => `${path} ${JSON.stringify(range)}`;

    const read: ReadAgain[] = [];
    /** The id of each definition. One that Tree-sitter cannot read has none. */
    const ids = new Map<Definition, string>();
    /** The models, by where the second argument of their call is written. */
    const modelAt = new Map<string, Definition>();
    for (const { path } of files) {
      attempt(path, () => {
        const found = definitionsOf(path);
        const again = found.length > 0 && readAgain(path, found.map(additionOf));
        if (!again) return;
        read.push(again);
        const named = new Map(again.file.names.map((n) => [JSON.stringify(n.range), n.entityId]));
        for (const each of found) {
          const id = named.get(JSON.stringify(rangeOf(each.variable?.name ?? each.made)));
          if (id === undefined) continue;
          ids.set(each, id);
          if (each.model) modelAt.set(at(path, rangeOf(unwrap(each.model.schema))), each);
        }
      });
    }

    const entities = read.flatMap(({ replaced }) => replaced);
    const added = read.flatMap((file) => file.added);
    const newIds = new Map(entities.map(({ id, by }) => [id, by.id]));
    const newId = (id: string) => newIds.get(id) ?? id;
    const schemaIds = new Set([...ids].flatMap(([{ model }, id]) => (model ? [] : [id])));
    const ownerOf = newOwners(added);

    const dependencies: Dependency[] = [];
    const link = (
      sourceId: string,
      targetId: string,
      range: Range,
      edge: Pick<Dependency, 'type' | 'rule'> & Partial<Pick<Dependency, 'status'>>,
    ) => dependencies.push({ sourceId, targetId, status: 'resolved', ...edge, evidence: [range] });

    /** The model whose schema is written at a range, when what is there is a schema. */
    const modelWith = (source: Entity, range: Range, targetId: string) => {
      const model = schemaIds.has(targetId) ? modelAt.get(at(source.path, range)) : undefined;
      return model && ids.get(model);
    };
    const usesSchema = { type: 'USES_SCHEMA', rule: 'model-schema' } as const;

    // A schema that is written inside the call is not a use that F04 could see.
    for (const [{ variable, made, model }, id] of ids) {
      if (model || variable) continue;
      const range = rangeOf(made);
      const holder = modelAt.get(at(context.sources.pathOf(made.getSourceFile()) ?? '', range));
      const sourceId = holder && ids.get(holder);
      if (sourceId !== undefined) link(sourceId, id, range, usesSchema);
    }

    const evidence: UseOfLink[] = [];
    for (const { sourceId, targetId, type, rule, status, evidence: uses } of input.earlier.flatMap(
      (output) => output.dependencies,
    )) {
      const source = byId.get(sourceId);
      if (!source || type !== 'REFERENCES') continue;
      for (const range of uses) {
        // F04 has proven what the argument leads to: its link gets a type of its own.
        const model = modelWith(source, range, newId(targetId));
        const owner = model ?? ownerOf(source, range);
        if (owner === undefined) continue;
        evidence.push({ sourceId, targetId, type, range });
        link(owner, newId(targetId), range, model ? usesSchema : { type, rule, status });
      }
    }

    const nodeAt = nodeFinder(context);
    const definitionOf = definitionFollower(context, ids.keys());
    const unresolvedReferences: UnresolvedReference[] = [];
    const removed: UnresolvedReference[] = [];
    for (const reference of input.earlier.flatMap((output) => output.unresolvedReferences)) {
      const { sourceId, reason, range, candidateTargetIds } = reference;
      const source = byId.get(sourceId);
      if (!source) continue;
      const owner = ownerOf(source, range);
      if (reason !== 'no-entity' && owner === undefined) continue;
      attempt(source.path, () => {
        const node = nodeAt(source.path, range);
        if (!node) return;
        const called = calledIn(node);
        const definition = reason === 'no-entity' ? definitionOf(called ?? node) : undefined;
        const targetId = definition && ids.get(definition);
        // A call is made by the function around it, or by the file.
        const sourceNow = (called ? undefined : owner) ?? newId(sourceId);
        if (targetId !== undefined) {
          const model = modelWith(source, range, targetId);
          link(model ?? sourceNow, targetId, range, model ? usesSchema : edgeOf(node));
        } else if (sourceNow !== newId(sourceId) && !isRequire(node)) {
          const candidates = candidateTargetIds.map(newId).sort();
          unresolvedReferences.push({
            ...reference,
            sourceId: sourceNow,
            candidateTargetIds: candidates,
          });
        } else return;
        removed.push(reference);
      });
    }

    const edits: Edits = {
      entities,
      evidence,
      unresolvedReferences: removed,
      files: read.map(({ file }) => file),
    };
    return {
      entities: added,
      dependencies,
      unresolvedReferences,
      externalCallCount: 0,
      limitations: [],
      edits,
    };
  };

import type { Dependency, Entity, Range, UnresolvedReference } from '@cs/contracts';
import ts from 'typescript';
import { enclosingEntity } from '../../parse/enclosing.ts';
import type { Parsers } from '../../parse/grammars.ts';
import { offsetReader } from '../../parse/positions.ts';
import type { Addition } from '../../parse/types.ts';
import type { Edits, UseOfLink } from '../../pipelines/stages.ts';
import type { ScriptContext, ScriptStep } from '../context.ts';
import { newOwners } from '../owner.ts';
import { fileReader, type ReadAgain } from '../read-again.ts';
import { isRequire, unwrap } from '../syntax.ts';
import { type Definition, mongooseDefinitions } from './definitions.ts';
import { definitionFollower, operationsIn } from './operations.ts';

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

/** Whether a call is made on a member of what `node` writes, as in `node.find()`. */
function isCalledOn(node: ts.Node): boolean {
  let outer = node;
  let isMember = false;
  for (;;) {
    const { parent } = outer;
    const reads = ts.isPropertyAccessExpression(parent) || ts.isElementAccessExpression(parent);
    if (reads && parent.expression === outer) isMember = true;
    else if (!ts.isExpression(parent) || unwrap(parent) === parent) {
      return isMember && ts.isCallExpression(parent) && parent.expression === outer;
    }
    outer = parent;
  }
}

/** The Mongoose schemas and models of one revision, and their links (FR-12). */
export const linkMongo =
  (parsers: Parsers): ScriptStep =>
  (context, input) => {
    const { files, sources, byId, entitiesOf, rangeOf, attempt } = context;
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
      const holder = modelAt.get(at(sources.pathOf(made.getSourceFile()) ?? '', range));
      const sourceId = holder && ids.get(holder);
      if (sourceId !== undefined) link(sourceId, id, range, usesSchema);
    }

    const definitionOf = definitionFollower(context, ids.keys());
    /** Where the model of each operation is named, with its id, and where the call is written. */
    const operatedOn = new Map<string, string>();
    const operations = new Set<string>();
    for (const { path } of ids.size > 0 ? files : []) {
      attempt(path, () => {
        const file = sources.sourceFile(path);
        for (const { type, call, on, model } of file ? operationsIn(file, definitionOf) : []) {
          const range = rangeOf(call);
          const start = { line: range.startLine, column: range.startColumn };
          const source = enclosingEntity(entitiesOf.get(path) ?? [], path, start);
          const targetId = ids.get(model);
          if (!source || targetId === undefined) continue;
          link(newId(source.id), targetId, range, { type, rule: 'model-operation' });
          operatedOn.set(at(path, rangeOf(on)), targetId);
          operations.add(at(path, range));
        }
      });
    }

    const evidence: UseOfLink[] = [];
    for (const { sourceId, targetId, type, rule, status, evidence: uses } of input.earlier.flatMap(
      (output) => output.dependencies,
    )) {
      const source = byId.get(sourceId);
      if (!source || type !== 'REFERENCES') continue;
      for (const range of uses) {
        // An operation has a link of its own.
        if (operatedOn.get(at(source.path, range)) === newId(targetId)) {
          evidence.push({ sourceId, targetId, type, range });
          continue;
        }
        // F04 has proven what the argument leads to: its link gets a type of its own.
        const model = modelWith(source, range, newId(targetId));
        const owner = model ?? ownerOf(source, range);
        if (owner === undefined) continue;
        evidence.push({ sourceId, targetId, type, range });
        link(owner, newId(targetId), range, model ? usesSchema : { type, rule, status });
      }
    }

    const nodeAt = nodeFinder(context);
    const unresolvedReferences: UnresolvedReference[] = [];
    const removed: UnresolvedReference[] = [];
    /** The calls that count as external now that it is known what they are made on. */
    const external = new Set<string>();
    for (const reference of input.earlier.flatMap((output) => output.unresolvedReferences)) {
      const { sourceId, reason, range, candidateTargetIds } = reference;
      const source = byId.get(sourceId);
      if (!source) continue;
      const place = at(source.path, range);
      if (operations.has(place)) {
        removed.push(reference);
        external.add(place);
        continue;
      }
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
        if (targetId !== undefined && isCalledOn(node)) external.add(place);
        if (targetId !== undefined && operatedOn.get(place) === targetId) {
          removed.push(reference);
          return;
        }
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
      externalCallCount: external.size,
      limitations: [],
      edits,
    };
  };

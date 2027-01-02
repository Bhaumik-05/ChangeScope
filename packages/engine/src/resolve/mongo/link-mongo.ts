import {
  type Dependency,
  type Entity,
  type Range,
  shorten,
  type UnresolvedReference,
} from '@cs/contracts';
import ts from 'typescript';
import { enclosingEntity } from '../../parse/enclosing.ts';
import { createEntity } from '../../parse/entity.ts';
import type { Parsers } from '../../parse/grammars.ts';
import { offsetReader } from '../../parse/positions.ts';
import type { Addition } from '../../parse/types.ts';
import type { Edits, UseOfLink } from '../../pipelines/stages.ts';
import type { ScriptContext, ScriptStep } from '../context.ts';
import { newOwners } from '../owner.ts';
import { fileReader, type ReadAgain } from '../read-again.ts';
import { isRequire, unwrap } from '../syntax.ts';
import { type Definition, type Lookup, mongooseDefinitions } from './definitions.ts';
import { documentFollower } from './documents.ts';
import { type Collection, driverCollections } from './driver.ts';
import { type LookedUp, modelLookup } from './lookups.ts';
import { operationsIn, targetFollower } from './operations.ts';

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

/** The Mongoose schemas and models and the collections of one revision, and their links (FR-12). */
export const linkMongo =
  (parsers: Parsers): ScriptStep =>
  (context, input) => {
    const { files, sources, byId, entityOf, entitiesOf, fileEntity, rangeOf, attempt } = context;
    const { definitionsIn, lookupsIn } = mongooseDefinitions(context);
    const readAgain = fileReader(input, parsers);
    const at = (path: string, range: Range) => `${path} ${JSON.stringify(range)}`;

    const read: ReadAgain[] = [];
    /** The id of each definition. One that Tree-sitter cannot read has none. */
    const ids = new Map<Definition, string>();
    /** The models, by where the second argument of their call is written. */
    const modelAt = new Map<string, Definition>();
    const lookups: Lookup[] = [];
    for (const { path } of files) {
      attempt(path, () => {
        const found = definitionsIn(path);
        lookups.push(...lookupsIn(path, found));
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

    // A schema written inside the call, or in a local `const`, is not a use that F04 could see.
    const madeAt = new Map([...ids].map(([{ made }, id]) => [made, id]));
    for (const [{ model }, id] of ids) {
      const schemaId = model?.own && madeAt.get(model.own);
      if (model && schemaId !== undefined) {
        link(id, schemaId, rangeOf(unwrap(model.schema)), usesSchema);
      }
    }

    const targetOf = targetFollower(context, ids.keys(), lookups);
    const documentOf = documentFollower(context, targetOf);
    const unresolvedReferences: UnresolvedReference[] = [];

    /** What a place in the code belongs to: the function around it, or the file. */
    const sourceAt = (path: string, { startLine, startColumn }: Range) =>
      enclosingEntity(entitiesOf.get(path) ?? [], path, { line: startLine, column: startColumn });

    const lookUp = modelLookup(context, ids.keys());
    const lookedUp = new Map<Lookup, LookedUp>();
    const byModelName = { rule: 'model-name', status: 'inferred' } as const;
    for (const lookup of lookups) {
      const found = lookUp(lookup);
      lookedUp.set(lookup, found);
      const { at: node } = lookup;
      const path = sources.pathOf(node.getSourceFile()) ?? '';
      const range = rangeOf(node);
      let holder: ts.Node = node.parent;
      while (ts.isExpression(holder) && unwrap(holder) === node) holder = holder.parent;
      const variable = ts.isVariableDeclaration(holder)
        ? byId.get(entityOf(holder) ?? '')
        : undefined;
      const source = variable ?? sourceAt(path, range);
      if (!source) continue;
      if ('model' in found) {
        const targetId = ids.get(found.model);
        if (variable && targetId !== undefined) {
          link(newId(variable.id), targetId, range, { type: 'REFERENCES', ...byModelName });
        }
        continue;
      }
      unresolvedReferences.push({
        sourceId: newId(source.id),
        expression: shorten(node.getText()),
        reason: found.reason,
        range,
        candidateTargetIds: found.candidates.flatMap((each) => ids.get(each) ?? []).sort(),
      });
    }

    /**
     * Where the model of each operation is named, with the id of a definition and nothing for a
     * lookup, and where the call is written.
     */
    const operatedOn = new Map<string, string | undefined>();
    const operations = new Set<string>();

    const { collectionOf, provenIn } = driverCollections(context);
    const packages = new Map(
      [...byId.values()].flatMap((each) => (each.kind === 'package' ? [[each.path, each]] : [])),
    );
    const collections = new Map<string, Entity>();
    const foundIn = new Map<string, Set<string>>();
    /** The id of a collection that a file uses: one for each name in each package. */
    const idOf = ({ at: node, name, files: through }: Collection, usedIn: string) => {
      const path = sources.pathOf(node.getSourceFile()) ?? '';
      const folder = packages.get(fileEntity(path)?.package ?? '');
      if (!folder) return undefined;
      operations.add(at(path, rangeOf(node)));
      const { id: _, key, ...held } = folder;
      const place = JSON.stringify([key, name]);
      const entity =
        collections.get(place) ??
        createEntity(input.snapshot.commitSha, {
          ...held,
          kind: 'collection',
          name,
          qualifiedName: name,
          details: { type: 'data-access', modelOrCollection: name },
        });
      collections.set(place, entity);
      const before = foundIn.get(entity.id) ?? [];
      foundIn.set(entity.id, new Set([...before, path, usedIn, ...through]));
      return entity.id;
    };

    const hasMongo =
      ids.size + lookups.length > 0 ||
      files.some(({ path }) => sources.sourceFile(path)?.text.includes('collection'));
    for (const { path } of hasMongo ? files : []) {
      attempt(path, () => {
        const file = sources.sourceFile(path);
        if (!file) return;
        for (const collection of provenIn(file)) idOf(collection, path);
        for (const operation of operationsIn(file, targetOf, documentOf, collectionOf)) {
          const { type, call } = operation;
          const range = rangeOf(call);
          const source = sourceAt(path, range);
          operations.add(at(path, range));
          if ('collection' in operation) {
            const { collection } = operation;
            const targetId = idOf(collection, path);
            const status = collection.isProven ? 'resolved' : 'inferred';
            if (!source || targetId === undefined) continue;
            link(newId(source.id), targetId, range, { type, rule: 'driver-operation', status });
            continue;
          }
          const { on, target } = operation;
          const found = 'at' in target ? lookedUp.get(target) : { model: target };
          // What a lookup does not find is reported there, and not at each operation.
          const modelId = 'at' in target ? undefined : ids.get(target);
          if (on) operatedOn.set(at(path, rangeOf(on)), modelId);
          const targetId = found && 'model' in found ? ids.get(found.model) : undefined;
          if (!source || targetId === undefined) continue;
          const edge = 'at' in target ? byModelName : { rule: 'model-operation' };
          const rule = on ? edge.rule : 'document-operation';
          link(newId(source.id), targetId, range, { type, ...edge, rule });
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
        const target = reason === 'no-entity' ? targetOf(called ?? node) : undefined;
        const targetId = target && !('at' in target) ? ids.get(target) : undefined;
        // A call is made by the function around it, or by the file.
        const sourceNow = (called ? undefined : owner) ?? newId(sourceId);
        const isOperation = target && operatedOn.has(place);
        if ((targetId !== undefined || isOperation) && isCalledOn(node)) external.add(place);
        if (isOperation) {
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
      entities: [...added, ...collections.values()],
      dependencies,
      unresolvedReferences,
      externalCallCount: external.size,
      limitations: [],
      edits,
      foundIn,
    };
  };

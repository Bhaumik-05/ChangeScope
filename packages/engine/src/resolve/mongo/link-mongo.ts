import type { Dependency, Entity, Range } from '@cs/contracts';
import { createEntity, numberKeys } from '../../parse/entity.ts';
import type { Edits, UseOfLink } from '../../pipelines/stages.ts';
import type { ScriptStep } from '../context.ts';
import { unwrap } from '../syntax.ts';
import { type Definition, mongooseDefinitions } from './definitions.ts';

const isSame = (a: Range, b: Range) =>
  a.startLine === b.startLine &&
  a.startColumn === b.startColumn &&
  a.endLine === b.endLine &&
  a.endColumn === b.endColumn;

/** The entity of a schema or model, in the place of the variable that holds it. */
function defined({ entity, model }: Definition): Entity {
  if (!model) return { ...entity, kind: 'schema' };
  const details = { type: 'data-access' as const, modelOrCollection: model.registeredName };
  return { ...entity, kind: 'model', details };
}

/** The Mongoose schemas and models of one revision, and their links (FR-12). */
export const linkMongo: ScriptStep = (context, { snapshot, earlier }) => {
  const { files, byId, rangeOf, attempt } = context;
  const definitionsOf = mongooseDefinitions(context);
  const definitions = new Map<string, Definition>();
  const entities: { id: string; by: Entity }[] = [];

  for (const file of files) {
    attempt(file.path, () => {
      const found = definitionsOf(file.path);
      if (found.length === 0) return;
      for (const each of found) definitions.set(each.entity.id, each);
      // The names are in source order, in which duplicates are numbered.
      const before = file.names.flatMap(({ entityId }) => byId.get(entityId) ?? []);
      const after = before.map((entity) => {
        const definition = definitions.get(entity.id);
        const { id: _id, key: _key, ...parts } = definition ? defined(definition) : entity;
        return createEntity(snapshot.commitSha, parts);
      });
      numberKeys(snapshot.commitSha, after).forEach((by, i) => {
        const old = before[i];
        if (old && (old.id !== by.id || definitions.has(old.id))) entities.push({ id: old.id, by });
      });
    });
  }

  const newIds = new Map(entities.map(({ id, by }) => [id, by.id]));
  const dependencies: Dependency[] = [];
  const evidence: UseOfLink[] = [];
  for (const { sourceId, targetId, type, evidence: uses } of earlier.flatMap(
    (output) => output.dependencies,
  )) {
    const model = definitions.get(sourceId)?.model;
    const target = definitions.get(targetId);
    if (!model || !target || target.model) continue;
    // F04 has proven what the argument leads to: its link gets a type of its own.
    const range = rangeOf(unwrap(model.schema));
    if (!uses.some((use) => isSame(use, range))) continue;
    evidence.push({ sourceId, targetId, type, range });
    dependencies.push({
      sourceId: newIds.get(sourceId) ?? sourceId,
      targetId: newIds.get(targetId) ?? targetId,
      type: 'USES_SCHEMA',
      status: 'resolved',
      rule: 'model-schema',
      evidence: [range],
    });
  }

  const edits: Edits = { entities, evidence, unresolvedReferences: [] };
  return { dependencies, unresolvedReferences: [], externalCallCount: 0, limitations: [], edits };
};

import { ChangeScopeError, type Entity, type Range } from '@cs/contracts';
import {
  type Edits,
  INVALID_STAGE_OUTPUT,
  type ParseResult,
  type ResolverOutput,
} from './stages.ts';

/** What the stages before a resolver gave. */
export interface Earlier {
  parse: ParseResult;
  earlier: readonly ResolverOutput[];
}

const place = (r: Range) => [r.startLine, r.startColumn, r.endLine, r.endColumn];

function missing(what: string): ChangeScopeError {
  return new ChangeScopeError(INVALID_STAGE_OUTPUT, `An edit names ${what}.`);
}

/**
 * What the earlier stages gave, with the edits of one resolver (F11 spec, "Replacing what earlier
 * stages gave"). All edits name entities as they were before the list, so that entities can take
 * each other's numbers. An edit that names something that is not there is `INVALID_STAGE_OUTPUT`.
 */
export function applyEdits(edits: Edits, { parse, earlier }: Earlier): Earlier {
  const replaced = new Map<string, Entity>();
  for (const { id, by } of edits.entities) {
    if (replaced.has(id)) throw missing('an entity that is replaced twice');
    replaced.set(id, by);
  }
  const entities = [...parse.entities, ...earlier.flatMap((output) => output.entities ?? [])];
  const held = new Set(entities.map((entity) => entity.id));
  for (const id of replaced.keys()) if (!held.has(id)) throw missing('an entity that is not there');

  const evidence = new Map<string, boolean>();
  for (const { sourceId, type, targetId, range } of edits.evidence) {
    evidence.set(JSON.stringify([sourceId, type, targetId, place(range)]), false);
  }
  const references = new Map<string, boolean>();
  for (const { sourceId, reason, range } of edits.unresolvedReferences) {
    references.set(JSON.stringify([sourceId, reason, place(range)]), false);
  }
  /** Whether one of the edits takes this out. It is noted, to find the edits that take nothing. */
  const isTaken = (from: Map<string, boolean>, parts: readonly unknown[]) => {
    const key = JSON.stringify(parts);
    if (!from.has(key)) return false;
    from.set(key, true);
    return true;
  };

  const entityOf = (entity: Entity) => replaced.get(entity.id) ?? entity;
  const newId = (id: string) => replaced.get(id)?.id ?? id;

  const after = earlier.map((output): ResolverOutput => {
    const dependencies = output.dependencies.flatMap((d) => {
      const kept = d.evidence.filter(
        (range) => !isTaken(evidence, [d.sourceId, d.type, d.targetId, place(range)]),
      );
      if (kept.length === 0 && d.evidence.length > 0) return [];
      return [{ ...d, sourceId: newId(d.sourceId), targetId: newId(d.targetId), evidence: kept }];
    });
    const unresolvedReferences = output.unresolvedReferences
      .filter((u) => !isTaken(references, [u.sourceId, u.reason, place(u.range)]))
      .map((u) => ({
        ...u,
        sourceId: newId(u.sourceId),
        candidateTargetIds: u.candidateTargetIds.map(newId),
      }));
    const added = output.entities && { entities: output.entities.map(entityOf) };
    return { ...output, ...added, dependencies, unresolvedReferences };
  });
  if ([...evidence.values()].includes(false)) throw missing('a use that is not there');
  if ([...references.values()].includes(false)) {
    throw missing('an unresolved reference that is not there');
  }

  const readAgain = new Map((edits.files ?? []).map((file) => [file.path, file]));
  const paths = new Set(parse.files.map((file) => file.path));
  for (const path of readAgain.keys())
    if (!paths.has(path)) throw missing('a file that is not there');

  return {
    parse: {
      ...parse,
      entities: parse.entities.map(entityOf),
      files: parse.files.map((file) => ({
        ...file,
        names: file.names.map((name) => ({ ...name, entityId: newId(name.entityId) })),
        ...readAgain.get(file.path),
      })),
    },
    earlier: after,
  };
}

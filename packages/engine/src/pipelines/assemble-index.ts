import {
  ChangeScopeError,
  type Dependency,
  type Entity,
  type Limitation,
  type Range,
  type RepositoryIndex,
  RepositoryIndexSchema,
  type UnresolvedReference,
} from '@cs/contracts';
import { ENGINE_VERSION } from '../version.ts';
import { DANGLING_DEPENDENCY, INVALID_STAGE_OUTPUT, type StageResults } from './stages.ts';

/** Strings compare by UTF-16 code unit, never by locale (NFR-04). */
function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareRanges(a: Range, b: Range): number {
  return (
    a.startLine - b.startLine ||
    a.startColumn - b.startColumn ||
    a.endLine - b.endLine ||
    a.endColumn - b.endColumn
  );
}

/** A missing range sorts first. */
function compareOptionalRanges(a: Range | undefined, b: Range | undefined): number {
  if (a === undefined || b === undefined) return a === b ? 0 : a === undefined ? -1 : 1;
  return compareRanges(a, b);
}

function compareLimitations(a: Limitation, b: Limitation): number {
  const byPath =
    a.path === undefined || b.path === undefined
      ? a.path === b.path
        ? 0
        : a.path === undefined
          ? -1
          : 1
      : compare(a.path, b.path);
  return (
    byPath ||
    compareOptionalRanges(a.range, b.range) ||
    compare(a.code, b.code) ||
    compare(a.message, b.message)
  );
}

/** Two limitations are duplicates when `code`, `message`, `path` and `range` are all equal. */
function limitationKey(l: Limitation): string {
  const r = l.range;
  return JSON.stringify([
    l.code,
    l.message,
    l.path ?? null,
    r ? [r.startLine, r.startColumn, r.endLine, r.endColumn] : null,
  ]);
}

function sortedUnion(lists: readonly (readonly Limitation[])[]): Limitation[] {
  const unique = new Map<string, Limitation>();
  for (const list of lists) {
    for (const limitation of list) unique.set(limitationKey(limitation), limitation);
  }
  return [...unique.values()].sort(compareLimitations);
}

function sortDependency(d: Dependency): Dependency {
  return { ...d, evidence: [...d.evidence].sort(compareRanges) };
}

function compareDependencies(a: Dependency, b: Dependency): number {
  return (
    compare(a.sourceId, b.sourceId) || compare(a.type, b.type) || compare(a.targetId, b.targetId)
  );
}

function sortUnresolved(u: UnresolvedReference): UnresolvedReference {
  return { ...u, candidateTargetIds: [...u.candidateTargetIds].sort(compare) };
}

function compareUnresolved(a: UnresolvedReference, b: UnresolvedReference): number {
  return (
    compare(a.sourceId, b.sourceId) ||
    compareRanges(a.range, b.range) ||
    compare(a.expression.text, b.expression.text)
  );
}

/** A bad entity makes every edge ambiguous, so it is fatal. Messages name the cause, not the data. */
function checkEntities(entities: readonly Entity[], commitSha: string): Map<string, Entity> {
  const byId = new Map<string, Entity>();
  for (const entity of entities) {
    if (entity.id !== `${commitSha}:${entity.key}`) {
      throw new ChangeScopeError(
        INVALID_STAGE_OUTPUT,
        'An entity id is not <commit SHA>:<key> for this revision.',
      );
    }
    if (byId.has(entity.id)) {
      throw new ChangeScopeError(INVALID_STAGE_OUTPUT, 'Two entities share the same id.');
    }
    byId.set(entity.id, entity);
  }
  return byId;
}

function rangeKey(r: Range): string {
  return `${r.startLine}:${r.startColumn}:${r.endLine}:${r.endColumn}`;
}

/** One dependency for each source, target and type: the weaker status, all evidence, the first rule. */
function mergeDependencies(list: readonly Dependency[]): Dependency[] {
  const groups = new Map<string, Dependency>();
  for (const d of list) {
    const key = JSON.stringify([d.sourceId, d.type, d.targetId]);
    const held = groups.get(key);
    if (held === undefined) {
      groups.set(key, d);
      continue;
    }
    const evidence = new Map<string, Range>();
    for (const r of [...held.evidence, ...d.evidence]) evidence.set(rangeKey(r), r);
    groups.set(key, {
      ...held,
      status: held.status === 'inferred' || d.status === 'inferred' ? 'inferred' : 'resolved',
      rule: compare(held.rule, d.rule) <= 0 ? held.rule : d.rule,
      evidence: [...evidence.values()],
    });
  }
  return [...groups.values()];
}

/**
 * Builds one `RepositoryIndex` from the stage results of a revision. Lists are sorted so the same
 * input in any order gives the same bytes (FR-14, FR-16, NFR-04). The result is checked with
 * `RepositoryIndexSchema`; a failure is `INVALID_STAGE_OUTPUT`.
 */
export function assembleIndex({ snapshot, parse, resolvers }: StageResults): RepositoryIndex {
  const entities = [...parse.entities, ...resolvers.flatMap((r) => r.entities ?? [])];
  const known = checkEntities(entities, snapshot.commitSha);

  // A bad edge cannot be traversed, so it is dropped and reported; the rest is unaffected.
  const dropped: Limitation[] = [];
  const dependencies = resolvers
    .flatMap((r) => r.dependencies)
    .filter((d) => {
      const source = known.get(d.sourceId);
      const target = known.get(d.targetId);
      if (source !== undefined && target !== undefined) return true;
      const side =
        source === undefined ? (target === undefined ? 'source and target' : 'source') : 'target';
      const limitation: Limitation = {
        code: DANGLING_DEPENDENCY,
        message: `A ${d.type} dependency was dropped because its ${side} is not an entity of this revision.`,
      };
      if (source !== undefined) limitation.path = source.path;
      if (d.evidence[0] !== undefined) limitation.range = d.evidence[0];
      dropped.push(limitation);
      return false;
    });
  const unresolvedReferences = resolvers
    .flatMap((r) => r.unresolvedReferences)
    .filter((u) => {
      if (known.has(u.sourceId)) return true;
      dropped.push({
        code: DANGLING_DEPENDENCY,
        message:
          'An unresolved reference was dropped because its source is not an entity of this revision.',
      });
      return false;
    });

  const candidate = {
    commitSha: snapshot.commitSha,
    engineVersion: ENGINE_VERSION,
    files: [...snapshot.files].sort((a, b) => compare(a.path, b.path)),
    entities: entities.sort((a, b) => compare(a.id, b.id)),
    dependencies: mergeDependencies(dependencies).map(sortDependency).sort(compareDependencies),
    unresolvedReferences: unresolvedReferences.map(sortUnresolved).sort(compareUnresolved),
    externalCallCount: resolvers.reduce((sum, r) => sum + r.externalCallCount, 0),
    diagnostics: sortedUnion([
      snapshot.limitations,
      parse.limitations,
      ...resolvers.map((r) => r.limitations),
      dropped,
    ]),
  };

  // Parsing also puts the keys of every object in schema order, so the JSON bytes do not depend on
  // how a stage built its objects.
  const checked = RepositoryIndexSchema.safeParse(candidate);
  if (!checked.success) {
    const places = [...new Set(checked.error.issues.map((i) => i.path.join('.')))].slice(0, 5);
    throw new ChangeScopeError(
      INVALID_STAGE_OUTPUT,
      `The assembled index does not match the schema at: ${places.join(', ')}.`,
    );
  }
  return checked.data;
}

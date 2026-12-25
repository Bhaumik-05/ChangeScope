import {
  ChangeScopeError,
  type Dependency,
  type Limitation,
  type Range,
  type RepositoryIndex,
  RepositoryIndexSchema,
  type UnresolvedReference,
} from '@cs/contracts';
import { ENGINE_VERSION } from '../version.ts';
import { INVALID_STAGE_OUTPUT, type StageResults } from './stages.ts';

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

/**
 * Builds one `RepositoryIndex` from the stage results of a revision. Lists are sorted so the same
 * input in any order gives the same bytes (FR-14, FR-16, NFR-04). The result is checked with
 * `RepositoryIndexSchema`; a failure is `INVALID_STAGE_OUTPUT`.
 */
export function assembleIndex({ snapshot, parse, resolvers }: StageResults): RepositoryIndex {
  const candidate = {
    commitSha: snapshot.commitSha,
    engineVersion: ENGINE_VERSION,
    files: [...snapshot.files].sort((a, b) => compare(a.path, b.path)),
    entities: [...parse.entities, ...resolvers.flatMap((r) => r.entities ?? [])].sort((a, b) =>
      compare(a.id, b.id),
    ),
    dependencies: resolvers
      .flatMap((r) => r.dependencies)
      .map(sortDependency)
      .sort(compareDependencies),
    unresolvedReferences: resolvers
      .flatMap((r) => r.unresolvedReferences)
      .map(sortUnresolved)
      .sort(compareUnresolved),
    externalCallCount: resolvers.reduce((sum, r) => sum + r.externalCallCount, 0),
    diagnostics: sortedUnion([
      snapshot.limitations,
      parse.limitations,
      ...resolvers.map((r) => r.limitations),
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

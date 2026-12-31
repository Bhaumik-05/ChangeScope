import type { ChangedEntity, Impact, Limitation, Range, UnresolvedReference } from '@cs/contracts';

// The order of the lists in an index and in the result of a comparison.

/** Strings compare by UTF-16 code unit, never by locale (NFR-04). */
export function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function compareRanges(a: Range, b: Range): number {
  return (
    a.startLine - b.startLine ||
    a.startColumn - b.startColumn ||
    a.endLine - b.endLine ||
    a.endColumn - b.endColumn
  );
}

export function compareChanges(a: ChangedEntity, b: ChangedEntity): number {
  return (
    compare(a.key, b.key) ||
    compare(a.changeKind, b.changeKind) ||
    compare(a.baseId ?? '', b.baseId ?? '') ||
    compare(a.headId ?? '', b.headId ?? '')
  );
}

/** Base first, then the nearest. */
export function compareImpacts(a: Impact, b: Impact): number {
  return (
    compare(a.revision, b.revision) || a.distance - b.distance || compare(a.entityId, b.entityId)
  );
}

/** A missing range sorts first. */
function compareOptionalRanges(a: Range | undefined, b: Range | undefined): number {
  if (a === undefined || b === undefined) return a === b ? 0 : a === undefined ? -1 : 1;
  return compareRanges(a, b);
}

export function compareLimitations(a: Limitation, b: Limitation): number {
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
export function limitationKey(l: Limitation): string {
  const r = l.range;
  return JSON.stringify([
    l.code,
    l.message,
    l.path ?? null,
    r ? [r.startLine, r.startColumn, r.endLine, r.endColumn] : null,
  ]);
}

export function sortCandidates(u: UnresolvedReference): UnresolvedReference {
  return { ...u, candidateTargetIds: [...u.candidateTargetIds].sort(compare) };
}

export function compareUnresolved(a: UnresolvedReference, b: UnresolvedReference): number {
  return (
    compare(a.sourceId, b.sourceId) ||
    compareRanges(a.range, b.range) ||
    compare(a.expression.text, b.expression.text)
  );
}

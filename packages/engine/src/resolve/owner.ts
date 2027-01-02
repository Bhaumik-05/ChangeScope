import type { Entity, Range } from '@cs/contracts';

const isBefore = (line: number, column: number, otherLine: number, otherColumn: number) =>
  line < otherLine || (line === otherLine && column < otherColumn);

/** Whether a range lies in another one, or is the same. */
const holds = (outer: Range, inner: Range) =>
  !isBefore(inner.startLine, inner.startColumn, outer.startLine, outer.startColumn) &&
  !isBefore(outer.endLine, outer.endColumn, inner.endLine, inner.endColumn);

/**
 * Finds the entity that became the source of a use, among those that a resolver added: the
 * innermost around it, when it lies inside what F04 took for the source.
 */
export function newOwners(added: readonly Entity[]) {
  const ofPath = new Map<string, Entity[]>();
  for (const entity of added) {
    const held = ofPath.get(entity.path);
    if (held) held.push(entity);
    else ofPath.set(entity.path, [entity]);
  }
  return (source: Entity, range: Range): string | undefined => {
    let owner: Entity | undefined;
    for (const entity of ofPath.get(source.path) ?? []) {
      if (!holds(entity.range, range)) continue;
      if (source.kind !== 'file' && !holds(source.range, entity.range)) continue;
      if (!owner || holds(owner.range, entity.range)) owner = entity;
    }
    return owner?.id;
  };
}

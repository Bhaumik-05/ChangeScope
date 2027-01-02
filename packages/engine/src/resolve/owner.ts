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

/**
 * The places that belong to entities which a resolver found, and not to the function or file around
 * them: the arguments of a route call belong to its endpoints. One register for each revision, so
 * that later resolvers give their links the same sources.
 */
export function placeOwners() {
  const ofPath = new Map<string, { range: Range; ids: string[] }[]>();
  return {
    add(path: string, range: Range, ids: readonly string[]): void {
      const held = ofPath.get(path) ?? [];
      ofPath.set(path, held);
      const same = held.find((each) => holds(each.range, range) && holds(range, each.range));
      if (same) same.ids.push(...ids);
      else held.push({ range, ids: [...ids] });
    },

    /**
     * The owners of a use, instead of the source that it has without them. A named function inside
     * the place keeps its own uses.
     */
    of(source: Entity, range: Range): readonly string[] | undefined {
      let owner: { range: Range; ids: string[] } | undefined;
      for (const place of ofPath.get(source.path) ?? []) {
        if (!holds(place.range, range)) continue;
        if (source.kind !== 'file' && !holds(source.range, place.range)) continue;
        if (!owner || holds(owner.range, place.range)) owner = place;
      }
      return owner?.ids;
    },
  };
}

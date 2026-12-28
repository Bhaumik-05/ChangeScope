import type { Entity } from '@cs/contracts';

/** An entity of base and its counterpart in head. One side is missing when nothing matches. */
export type EntityPair =
  | { base: Entity; head: Entity }
  | { base: Entity; head?: undefined }
  | { base?: undefined; head: Entity };

/** The package is left out: it follows from the path. */
const identity = (e: Entity) => JSON.stringify([e.path, e.kind, e.qualifiedName]);

/** Matches entities by path, kind and qualified name. Those that share all three pair in order. */
export function matchEntities(base: readonly Entity[], head: readonly Entity[]): EntityPair[] {
  const unmatched = new Map<string, Entity[]>();
  for (const entity of base) {
    const group = unmatched.get(identity(entity));
    if (group === undefined) unmatched.set(identity(entity), [entity]);
    else group.push(entity);
  }
  const pairs = head.map((entity): EntityPair => {
    const match = unmatched.get(identity(entity))?.shift();
    return match === undefined ? { head: entity } : { base: match, head: entity };
  });
  const deleted = [...unmatched.values()].flat().map((entity): EntityPair => ({ base: entity }));
  return [...pairs, ...deleted];
}

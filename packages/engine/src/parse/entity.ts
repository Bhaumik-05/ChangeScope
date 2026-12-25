import { type Entity, entityId, entityKey, numberDuplicates } from '@cs/contracts';

export type EntityParts = Omit<Entity, 'id' | 'key'>;

/** An entity with the key and ID that the contracts define. */
export function createEntity(commitSha: string, parts: EntityParts): Entity {
  const key = entityKey(parts);
  return { id: entityId(commitSha, key), key, ...parts };
}

/** Gives the later entities of one file that share a key `#2`, `#3`. Takes them in source order. */
export function numberKeys(commitSha: string, entities: readonly Entity[]): Entity[] {
  const keys = numberDuplicates(entities.map((e) => e.key));
  return entities.map((entity, i) => {
    const key = keys[i] ?? entity.key;
    return { ...entity, key, id: entityId(commitSha, key) };
  });
}

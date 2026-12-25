import { type Entity, entityId, entityKey } from '@cs/contracts';

export type EntityParts = Omit<Entity, 'id' | 'key'>;

/** An entity with the key and ID that the contracts define. */
export function createEntity(commitSha: string, parts: EntityParts): Entity {
  const key = entityKey(parts);
  return { id: entityId(commitSha, key), key, ...parts };
}

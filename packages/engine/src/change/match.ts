import type { Entity } from '@cs/contracts';
import type { ChangedFile } from '../git/diff.ts';
import type { ChangeInput, ChangeResult } from './types.ts';

/** An entity of base and its counterpart in head. One side is missing when nothing matches. */
export type EntityPair =
  | { base: Entity; head: Entity }
  | { base: Entity; head?: undefined }
  | { base?: undefined; head: Entity };

/** The path in head of each renamed file, by its path in base. */
export function renamedPaths(files: readonly ChangedFile[]): Map<string, string> {
  const renames = new Map<string, string>();
  for (const { status, oldPath, path } of files) {
    if (status === 'renamed' && oldPath !== undefined) renames.set(oldPath, path);
  }
  return renames;
}

export const isWholeFile = ({ kind }: Entity) => kind === 'file' || kind === 'document';

/**
 * What an entity is matched by. The package is left out: it follows from the path. A file or a
 * document has its path alone, because its name changes with it.
 */
function identity(entity: Entity, path: string): string {
  return JSON.stringify(isWholeFile(entity) ? [path] : [path, entity.kind, entity.qualifiedName]);
}

/** The place among the entities of one file that share a key: 1, or the number after `#`. */
function placeOf({ key }: Entity): number {
  // A `#` within a part of the key is encoded.
  const at = key.lastIndexOf('#');
  return at === -1 ? 1 : Number(key.slice(at + 1));
}

/** The entities by identity, each group in source order. */
function groupsOf(entities: readonly Entity[], pathOf: (entity: Entity) => string) {
  const groups = new Map<string, Entity[]>();
  for (const entity of entities) {
    const id = identity(entity, pathOf(entity));
    const group = groups.get(id);
    if (group === undefined) groups.set(id, [entity]);
    else group.push(entity);
  }
  for (const group of groups.values()) group.sort((a, b) => placeOf(a) - placeOf(b));
  return groups;
}

/** Pairs entities that share an identity: equal hashes first, then what is left, in source order. */
function pairGroup(base: readonly Entity[], head: readonly Entity[]): EntityPair[] {
  const byHash = new Map<string, Entity[]>();
  for (const entity of base) {
    const same = byHash.get(entity.contentHash);
    if (same === undefined) byHash.set(entity.contentHash, [entity]);
    else same.push(entity);
  }
  const matches = new Map<Entity, Entity>();
  for (const entity of head) {
    const match = byHash.get(entity.contentHash)?.shift();
    if (match !== undefined) matches.set(entity, match);
  }
  const paired = new Set(matches.values());
  const left = base.filter((entity) => !paired.has(entity));
  const pairs = head.map((entity): EntityPair => {
    const match = matches.get(entity) ?? left.shift();
    return match === undefined ? { head: entity } : { base: match, head: entity };
  });
  return [...pairs, ...left.map((entity): EntityPair => ({ base: entity }))];
}

/**
 * Matches entities by path, kind and qualified name, after translating the paths of base by
 * `renames` (FR-18).
 */
export function matchEntities(
  base: readonly Entity[],
  head: readonly Entity[],
  renames: ReadonlyMap<string, string>,
): EntityPair[] {
  const baseGroups = groupsOf(base, ({ path }) => renames.get(path) ?? path);
  const headGroups = groupsOf(head, ({ path }) => path);
  const ids = new Set([...headGroups.keys(), ...baseGroups.keys()]);
  return [...ids].flatMap((id) => pairGroup(baseGroups.get(id) ?? [], headGroups.get(id) ?? []));
}

/** The entities of two compared revisions, matched as the change detection did it. */
export function matchRevisions(
  { base, head, diff }: ChangeInput,
  { matchedHashes }: ChangeResult,
): EntityPair[] {
  const matchable = (entities: readonly Entity[]) =>
    matchedHashes
      ? entities.map((e) => ({ ...e, contentHash: matchedHashes.get(e.id) ?? e.contentHash }))
      : entities;
  return matchEntities(
    matchable(base.index.entities),
    matchable(head.index.entities),
    renamedPaths(diff.files),
  );
}

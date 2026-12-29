import type { Dependency, Entity, Range, RepositoryIndex } from '@cs/contracts';
import { notFullyRead } from './incomplete.ts';
import type { EntityPair } from './match.ts';

/** A class component has no signature; one that is a function has. */
const isClassComponent = ({ kind, signature }: Entity) =>
  kind === 'component' && signature === undefined;

const callables: ReadonlySet<Entity['kind']> = new Set(['function', 'component', 'hook', 'method']);

const startsBefore = (a: Range, b: Range) =>
  a.startLine - b.startLine || a.startColumn - b.startColumn;
const endsAfter = (a: Range, b: Range) => b.endLine - a.endLine || b.endColumn - a.endColumn;
/** Whether `a` ends where `b` starts, or earlier. */
const isPast = (a: Range, b: Range) =>
  a.endLine < b.startLine || (a.endLine === b.startLine && a.endColumn <= b.startColumn);

/**
 * The ID of the class component that each of its methods, and each named function nested in one,
 * belongs to, by the ID of the method or function. Only the innermost class counts.
 */
function componentsOfMembers(entities: readonly Entity[]): Map<string, string> {
  const withComponents = new Set(entities.filter(isClassComponent).map(({ path }) => path));
  const byPath = new Map<string, Entity[]>();
  for (const entity of entities) {
    if (!withComponents.has(entity.path)) continue;
    if (entity.kind !== 'class' && !callables.has(entity.kind)) continue;
    const held = byPath.get(entity.path);
    if (held) held.push(entity);
    else byPath.set(entity.path, [entity]);
  }

  const owners = new Map<string, string>();
  for (const ofFile of byPath.values()) {
    // An entity comes after everything that it is written in.
    ofFile.sort((a, b) => startsBefore(a.range, b.range) || endsAfter(a.range, b.range));
    const around: Entity[] = [];
    for (const entity of ofFile) {
      let parent = around.at(-1);
      while (parent && isPast(parent.range, entity.range)) {
        around.pop();
        parent = around.at(-1);
      }
      around.push(entity);
      if (!parent || entity.kind === 'class' || isClassComponent(entity)) continue;
      let owner: string | undefined;
      if (isClassComponent(parent)) owner = parent.id;
      // A method written directly in a function is that of a class without a name.
      else if (entity.kind !== 'method') owner = owners.get(parent.id);
      if (owner !== undefined) owners.set(entity.id, owner);
    }
  }
  return owners;
}

/** The IDs that each entity has links of one type to, by its ID. */
function linksOf({ dependencies }: RepositoryIndex, wanted: Dependency['type']) {
  const links = new Map<string, string[]>();
  for (const { type, sourceId, targetId } of dependencies) {
    if (type !== wanted) continue;
    const held = links.get(sourceId);
    if (held) held.push(targetId);
    else links.set(sourceId, [targetId]);
  }
  return links;
}

/**
 * Whether a link that one revision has can be missing in the other only because a file could not be
 * read there. `index` is the revision that has the link, `unread` holds the files of the other, and
 * `pathThere` gives the path there of a file here.
 */
function lossUnknown(
  index: RepositoryIndex,
  unread: ReadonlySet<string>,
  pathThere: (path: string) => string,
): (source: Entity, targetId: string) => boolean {
  const pathOf = new Map(index.entities.map(({ id, path }) => [id, path]));
  const imported = new Map<string, Set<string>>();
  for (const [id, targets] of linksOf(index, 'IMPORTS')) {
    imported.set(pathOf.get(id) ?? '', new Set(targets.map((target) => pathOf.get(target) ?? '')));
  }
  const isUnread = (path: string) => unread.has(pathThere(path));
  return (source, targetId) => {
    const target = pathOf.get(targetId) ?? '';
    if (isUnread(source.path) || isUnread(target)) return true;
    const direct = imported.get(source.path) ?? new Set();
    // Only a component that comes through another file can be lost by an error in that file.
    if (target === source.path || direct.has(target)) return false;
    return [...direct].some(isUnread);
  };
}

/** What F06 tells about React components beyond their own code (FR-19). */
export interface ComponentChanges {
  /** Whether a changed method, or a function nested in one, is part of this class component. */
  hasMember: (base: Entity, head: Entity) => boolean;
  /** Whether a component, or a method of a class component, renders other components than before. */
  hasOtherUse: (base: Entity, head: Entity) => boolean;
}

/** `pairs` holds every matched entity, and `changed` those of them that changed by themselves. */
export function componentChanges(
  base: RepositoryIndex,
  head: RepositoryIndex,
  pairs: readonly EntityPair[],
  changed: readonly EntityPair[],
  renames: ReadonlyMap<string, string>,
): ComponentChanges {
  const before = componentsOfMembers(base.entities);
  const after = componentsOfMembers(head.entities);
  const withMember = new Set<string | undefined>(
    changed.flatMap((pair) => [
      pair.base && before.get(pair.base.id),
      pair.head && after.get(pair.head.id),
    ]),
  );

  const [rendersBefore, rendersAfter] = [linksOf(base, 'RENDERS'), linksOf(head, 'RENDERS')];
  const oldPaths = new Map([...renames].map(([oldPath, path]) => [path, oldPath]));
  const lostUnknown = lossUnknown(base, notFullyRead(head), (path) => renames.get(path) ?? path);
  const gainUnknown = lossUnknown(head, notFullyRead(base), (path) => oldPaths.get(path) ?? path);
  /** The ID in head of each matched entity of base. */
  const matches = new Map<string, string>();
  for (const pair of pairs) {
    if (pair.base && pair.head) matches.set(pair.base.id, pair.head.id);
  }

  const canRender = (from: Entity, to: Entity) =>
    from.kind === 'component' ||
    (from.kind === 'method' && before.has(from.id) && after.has(to.id));

  return {
    hasMember: (from, to) =>
      isClassComponent(from) &&
      isClassComponent(to) &&
      (withMember.has(from.id) || withMember.has(to.id)),

    hasOtherUse(from, to) {
      if (from.contentHash === to.contentHash || !canRender(from, to)) return false;
      const old = rendersBefore.get(from.id) ?? [];
      const current = rendersAfter.get(to.id) ?? [];
      const [held, holds] = [new Set(old.map((id) => matches.get(id) ?? id)), new Set(current)];
      return (
        old.some((id) => !holds.has(matches.get(id) ?? id) && !lostUnknown(from, id)) ||
        current.some((id) => !held.has(id) && !gainUnknown(to, id))
      );
    },
  };
}

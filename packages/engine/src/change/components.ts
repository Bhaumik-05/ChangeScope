import type { Entity, Range, RepositoryIndex } from '@cs/contracts';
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

/** What each entity renders, by its ID. */
function renderedBy({ dependencies }: RepositoryIndex): Map<string, string[]> {
  const rendered = new Map<string, string[]>();
  for (const { type, sourceId, targetId } of dependencies) {
    if (type !== 'RENDERS') continue;
    const held = rendered.get(sourceId);
    if (held) held.push(targetId);
    else rendered.set(sourceId, [targetId]);
  }
  return rendered;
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

  const [rendersBefore, rendersAfter] = [renderedBy(base), renderedBy(head)];
  const [unreadBefore, unreadAfter] = [notFullyRead(base), notFullyRead(head)];
  const oldPaths = new Map([...renames].map(([oldPath, path]) => [path, oldPath]));
  const targets = { base: new Map<string, Entity>(), head: new Map<string, Entity>() };
  /** The ID in head of each matched entity of base. */
  const matches = new Map<string, string>();
  for (const pair of pairs) {
    if (pair.base) targets.base.set(pair.base.id, pair.base);
    if (pair.head) targets.head.set(pair.head.id, pair.head);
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
      // A link that is missing because a file could not be read says nothing.
      const lost = old.some((id) => {
        const path = targets.base.get(id)?.path ?? '';
        return !holds.has(matches.get(id) ?? id) && !unreadAfter.has(renames.get(path) ?? path);
      });
      const gained = current.some((id) => {
        const path = targets.head.get(id)?.path ?? '';
        return !held.has(id) && !unreadBefore.has(oldPaths.get(path) ?? path);
      });
      return (lost && !unreadAfter.has(to.path)) || (gained && !unreadBefore.has(from.path));
    },
  };
}

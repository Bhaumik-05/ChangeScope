import type { RepositoryIndex } from '@cs/contracts';
import { eligibleLinks } from './eligible.ts';

/**
 * The IDs of the entities of one revision that can reach themselves over eligible links (SRS §3.3)
 * by way of at least one other: the strongly connected groups of two or more. It is Tarjan's
 * algorithm with a stack of its own, because a chain can be deeper than the call stack.
 */
export function entitiesInCycles(index: RepositoryIndex): Set<string> {
  const targets = new Map(index.entities.map(({ id }) => [id, [] as string[]]));
  for (const { sourceId, targetId } of eligibleLinks(index)) targets.get(sourceId)?.push(targetId);

  const inCycles = new Set<string>();
  /** The order of the first visit, and the lowest one that is reached from there. */
  const visits = new Map<string, { order: number; lowest: number; grouped: boolean }>();
  /** Visited, but not in a group yet. */
  const open: string[] = [];

  const enter = (id: string) => {
    const visit = { order: visits.size, lowest: visits.size, grouped: false };
    visits.set(id, visit);
    open.push(id);
    return { id, visit, next: 0 };
  };

  for (const root of targets.keys()) {
    if (visits.has(root)) continue;
    const walk = [enter(root)];
    for (let at = walk.at(-1); at; at = walk.at(-1)) {
      const target = targets.get(at.id)?.[at.next];
      if (target !== undefined) {
        at.next += 1;
        const seen = visits.get(target);
        if (!seen) walk.push(enter(target));
        else if (!seen.grouped) at.visit.lowest = Math.min(at.visit.lowest, seen.order);
        continue;
      }
      walk.pop();
      const caller = walk.at(-1);
      if (caller) caller.visit.lowest = Math.min(caller.visit.lowest, at.visit.lowest);
      if (at.visit.lowest !== at.visit.order) continue;
      const group = open.splice(open.lastIndexOf(at.id));
      for (const id of group) {
        const visit = visits.get(id);
        if (visit) visit.grouped = true;
        if (group.length > 1) inCycles.add(id);
      }
    }
  }
  return inCycles;
}

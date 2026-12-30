import type { Dependency } from '@cs/contracts';
import type { DependencyGraph } from '../graph/graph.ts';

/** How an entity depends on the nearest changed ones. */
export interface Trace {
  entityId: string;
  /** From a changed entity to this one, against the direction of the links (SRS §3.4). */
  steps: Dependency[];
  /** Every changed entity at the distance of this one, sorted. The path starts at one of them. */
  causes: readonly string[];
}

/** The best path of an entity to a changed one, as its first link; a changed one has none. */
interface Reached {
  distance: number;
  inferred: number;
  link?: Dependency;
  causes: readonly string[];
}

const changedAt = (id: string): Reached => ({ distance: 0, inferred: 0, causes: [id] });

/**
 * The best path over one of `links` to what is one step nearer, given the best paths of those
 * (FR-21): the fewest inferred links, then the smaller ID, then the first type. What follows a link
 * is the best path of its target, so this also holds for the whole path.
 */
function best(
  links: readonly Dependency[],
  reached: ReadonlyMap<string, Reached>,
  distance: number,
): Reached | undefined {
  let held: { link: Dependency; inferred: number } | undefined;
  const causes = new Set<readonly string[]>();
  for (const link of links) {
    const next = reached.get(link.targetId);
    if (next?.distance !== distance - 1) continue;
    const inferred = next.inferred + (link.status === 'inferred' ? 1 : 0);
    const order =
      held &&
      (inferred - held.inferred ||
        compare(link.targetId, held.link.targetId) ||
        compare(link.type, held.link.type));
    if (order === undefined || order < 0) held = { link, inferred };
    causes.add(next.causes);
  }
  // Entities behind the same one share its list, which can be long.
  const [only = [], ...more] = causes;
  return (
    held && {
      distance,
      ...held,
      causes: more.length === 0 ? only : [...new Set([only, ...more].flat())],
    }
  );
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function traceOf(entityId: string, reached: ReadonlyMap<string, Reached>): Trace {
  const steps: Dependency[] = [];
  const first = reached.get(entityId);
  for (let link = first?.link; link; link = reached.get(link.targetId)?.link) steps.push(link);
  return { entityId, steps: steps.reverse(), causes: [...(first?.causes ?? [])].sort() };
}

/**
 * The entities that depend on one of `changed`, other than themselves (FR-20). A link from a test
 * file is not followed (SRS §3.3).
 */
export function trace(graph: DependencyGraph, changed: readonly string[]): Trace[] {
  const starts = new Set(changed);
  const inTest = (id: string) => graph.node(id)?.entity.layer === 'test';
  const usedBy = (id: string) => (inTest(id) ? [] : graph.outgoing(id));

  // One breadth-first walk from all changed entities at once gives every other entity its distance.
  // What is nearer comes first, so it has its best path when what depends on it asks for that.
  const reached = new Map([...starts].map((id) => [id, changedAt(id)]));
  const distances = new Map([...starts].map((id) => [id, 0]));
  for (const [id, distance] of distances) {
    if (distance > 0) {
      const path = best(usedBy(id), reached, distance);
      if (path) reached.set(id, path);
    }
    for (const { sourceId } of graph.incoming(id)) {
      if (!distances.has(sourceId) && !inTest(sourceId)) distances.set(sourceId, distance + 1);
    }
  }

  const traces = [...reached.keys()]
    .filter((id) => !starts.has(id))
    .map((id) => traceOf(id, reached));
  for (const id of starts) {
    const path = traceOfChanged(id);
    if (path) traces.push(path);
  }
  return traces;

  /** A changed entity is at distance 0 of itself, so the others are looked for from it. */
  function traceOfChanged(entityId: string): Trace | undefined {
    const seen = new Set([entityId]);
    const levels = [[entityId]];
    for (let level = levels[0]; level && level.length > 0; level = levels.at(-1)) {
      const next: string[] = [];
      for (const id of level) {
        for (const { targetId } of usedBy(id)) {
          if (seen.has(targetId)) continue;
          seen.add(targetId);
          next.push(targetId);
        }
      }
      const others = next.filter((id) => starts.has(id));
      if (others.length > 0) {
        const found = new Map(others.map((id) => [id, changedAt(id)]));
        for (const [i, ids] of levels.toReversed().entries()) {
          for (const id of ids) {
            const path = best(usedBy(id), found, i + 1);
            if (path) found.set(id, path);
          }
        }
        return traceOf(entityId, found);
      }
      levels.push(next);
    }
    return undefined;
  }
}

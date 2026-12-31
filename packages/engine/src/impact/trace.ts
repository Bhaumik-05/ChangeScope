import type { Dependency } from '@cs/contracts';
import type { DependencyGraph } from '../graph/graph.ts';
import { isEligibleSource } from './eligible.ts';

/** An entity that depends on a changed one other than itself, and over how many links at least. */
export interface Found {
  entityId: string;
  distance: number;
}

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

const isFollowed = (graph: DependencyGraph, id: string) => isEligibleSource(graph.node(id)?.entity);

/** What an entity depends on. A link from a test file is not followed (SRS §3.3). */
const usedBy = (graph: DependencyGraph, id: string) =>
  isFollowed(graph, id) ? graph.outgoing(id) : [];

/** A changed entity that another one depends on, or is. */
interface Near {
  changed: string;
  distance: number;
}

/**
 * For each entity that depends on a changed one, the nearest and the nearest other than that. Two are
 * enough to know how far any entity is from the changes other than a given one.
 */
export type Nearest = ReadonlyMap<string, readonly Near[]>;

/** One breadth-first walk from all changed entities at once, which passes each entity twice at most. */
export function nearestChanges(graph: DependencyGraph, changed: readonly string[]): Nearest {
  const nearest = new Map<string, Near[]>();
  const queue: [string, Near][] = [];
  const reach = (id: string, near: Near) => {
    const held = nearest.get(id) ?? [];
    if (held.length === 2 || held[0]?.changed === near.changed) return;
    nearest.set(id, [...held, near]);
    queue.push([id, near]);
  };
  for (const id of new Set(changed)) reach(id, { changed: id, distance: 0 });
  // The queue grows while it is read.
  for (const [id, near] of queue) {
    const next = { ...near, distance: near.distance + 1 };
    for (const { sourceId } of graph.incoming(id)) {
      if (isFollowed(graph, sourceId)) reach(sourceId, next);
    }
  }
  return nearest;
}

/** The distance of an entity to the nearest changed one that is not `except`. */
const distanceOf = (nearest: Nearest, id: string, except: string) =>
  nearest.get(id)?.find(({ changed }) => changed !== except)?.distance;

/** The entities that depend on a changed one other than themselves (FR-20), nearest first, by ID. */
export function affectedIn(nearest: Nearest): Found[] {
  return [...nearest.keys()]
    .flatMap((entityId) => {
      const distance = distanceOf(nearest, entityId, entityId);
      return distance === undefined ? [] : { entityId, distance };
    })
    .sort((a, b) => a.distance - b.distance || compare(a.entityId, b.entityId));
}

/**
 * The path and causes of each of `affected`, in that order. It is the start of what `affectedIn`
 * gives, so what is nearer has its best path when an entity that depends on it asks for that.
 */
export function trace(
  graph: DependencyGraph,
  nearest: Nearest,
  affected: readonly Found[],
): Trace[] {
  const isChanged = (id: string) => nearest.get(id)?.[0]?.distance === 0;
  const reached = new Map<string, Reached>();
  for (const id of nearest.keys()) if (isChanged(id)) reached.set(id, changedAt(id));

  return affected.map(({ entityId, distance }) => {
    if (isChanged(entityId)) return traceOf(entityId, reachedFromChanged(entityId, distance));
    const path = best(usedBy(graph, entityId), reached, distance);
    if (path) reached.set(entityId, path);
    return traceOf(entityId, reached);
  });

  /**
   * A changed entity is at distance 0 of itself, so the best paths to the others are looked for from
   * it. Only what is on a shortest path to one of them is visited.
   */
  function reachedFromChanged(entityId: string, distance: number): Map<string, Reached> {
    const levels = [[entityId]];
    for (let left = distance - 1; left >= 0; left -= 1) {
      const next = new Set<string>();
      for (const id of levels.at(-1) ?? []) {
        for (const { targetId } of usedBy(graph, id)) {
          if (distanceOf(nearest, targetId, entityId) === left) next.add(targetId);
        }
      }
      levels.push([...next]);
    }
    const found = new Map((levels.pop() ?? []).map((id) => [id, changedAt(id)]));
    for (const [i, ids] of levels.toReversed().entries()) {
      for (const id of ids) {
        const path = best(usedBy(graph, id), found, i + 1);
        if (path) found.set(id, path);
      }
    }
    return found;
  }
}

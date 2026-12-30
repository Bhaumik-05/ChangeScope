import type { Dependency } from '@cs/contracts';
import type { DependencyGraph } from '../graph/graph.ts';

/** How an entity is reached from the changed ones. */
export interface Trace {
  entityId: string;
  /** From the changed entity to this one, against the direction of the links (SRS §3.4). */
  steps: Dependency[];
  /** The changed entity that the path starts at. */
  causeId: string;
}

/**
 * The entities that depend on one of `starts`, each with a shortest path to it, nearest first
 * (FR-20). One breadth-first walk from all starts at once. A link from a test file is not followed
 * (SRS §3.3).
 */
export function trace(graph: DependencyGraph, starts: readonly string[]): Trace[] {
  /** The link by which each entity was first reached; a start has none. */
  const reachedBy = new Map<string, Dependency | undefined>(starts.map((id) => [id, undefined]));
  // A map also visits what is added to it while it is walked.
  for (const id of reachedBy.keys()) {
    for (const link of graph.incoming(id)) {
      if (reachedBy.has(link.sourceId)) continue;
      if (graph.node(link.sourceId)?.entity.layer === 'test') continue;
      reachedBy.set(link.sourceId, link);
    }
  }

  return [...reachedBy].flatMap(([entityId, reached]) => {
    if (reached === undefined) return [];
    const steps: Dependency[] = [];
    let causeId = entityId;
    for (let link: Dependency | undefined = reached; link; link = reachedBy.get(causeId)) {
      steps.push(link);
      causeId = link.targetId;
    }
    return [{ entityId, steps: steps.reverse(), causeId }];
  });
}

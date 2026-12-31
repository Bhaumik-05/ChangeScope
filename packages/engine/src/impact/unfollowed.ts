import type { ReportLimitation, Revision } from '@cs/contracts';
import type { DependencyGraph } from '../graph/graph.ts';
import { isEligibleSource } from './eligible.ts';

/**
 * One limitation for each of `entityIds`, the changed and affected entities of a revision, that an
 * unresolved reference may mean (NFR-06). The reference gives no impact, because its target is not
 * proven. The entity itself and callers in test files do not count.
 */
export function unfollowedCallers(
  revision: Revision,
  graph: DependencyGraph,
  entityIds: readonly string[],
): ReportLimitation[] {
  const callers = new Map(entityIds.map((id) => [id, new Set<string>()]));
  for (const { sourceId, candidateTargetIds } of graph.unresolvedReferences) {
    if (!isEligibleSource(graph.node(sourceId)?.entity)) continue;
    for (const id of candidateTargetIds) {
      if (id !== sourceId) callers.get(id)?.add(sourceId);
    }
  }
  return [...callers].flatMap(([id, { size }]) => {
    const entity = graph.node(id)?.entity;
    if (!entity || size === 0) return [];
    return {
      code: 'POSSIBLE_DEPENDENTS_NOT_FOLLOWED',
      message: `Callers of ${entity.qualifiedName} in ${revision} that could not be followed: ${size}.`,
      path: entity.path,
      range: entity.range,
      revisions: [revision],
    };
  });
}

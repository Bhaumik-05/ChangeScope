import { ChangeScopeError, type Impact, type Limitation, type Revision } from '@cs/contracts';
import type { DependencyGraph } from '../graph/graph.ts';
import type { ImpactLimits } from './types.ts';

/** The SRS §5.1 values for one revision (NFR-03). */
const DEFAULT_LIMITS: Readonly<ImpactLimits> = Object.freeze({ maxDepth: 10, maxEntities: 5000 });

/** The limits of the caller over the defaults. Fails with `INVALID_LIMIT`. */
export function limitsFrom(given: Partial<ImpactLimits>): ImpactLimits {
  const limits = { ...DEFAULT_LIMITS, ...given };
  for (const limit of [limits.maxDepth, limits.maxEntities]) {
    if (!Number.isSafeInteger(limit) || limit < 1) {
      throw new ChangeScopeError('INVALID_LIMIT', 'A limit must be a whole number of at least 1.');
    }
  }
  return limits;
}

/**
 * Cuts the impacts of one revision, which are sorted by distance and ID, at the limits. An impact is
 * marked when one that was cut depends on it directly. When both limits are exceeded, the entity
 * limit is the one that is named, because the walk would have stopped there (FR-20).
 */
export function cutImpacts(
  revision: Revision,
  graph: DependencyGraph,
  impacts: readonly Impact[],
  { maxDepth, maxEntities }: ImpactLimits,
): { impacts: Impact[]; limitations: Limitation[] } {
  const near = impacts.filter(({ distance }) => distance <= maxDepth);
  const kept = near.slice(0, maxEntities);
  if (kept.length === impacts.length) return { impacts: kept, limitations: [] };

  // Nothing in a test file is an impact, so no link from one is seen here.
  const leftOut = impacts.slice(kept.length);
  const cutAfter = new Set(
    leftOut.flatMap(({ entityId }) => graph.outgoing(entityId).map(({ targetId }) => targetId)),
  );
  return {
    impacts: kept.map((impact) => ({ ...impact, truncated: cutAfter.has(impact.entityId) })),
    limitations: [
      kept.length < near.length
        ? {
            code: 'IMPACT_ENTITY_LIMIT',
            message: `Impact in ${revision} is cut at the limit of ${maxEntities} entities.`,
          }
        : {
            code: 'IMPACT_DEPTH_LIMIT',
            message: `Impact in ${revision} is cut at the depth limit of ${maxDepth}.`,
          },
    ],
  };
}

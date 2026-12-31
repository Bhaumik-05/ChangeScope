import { ChangeScopeError, type ReportLimitation, type Revision } from '@cs/contracts';
import type { DependencyGraph } from '../graph/graph.ts';
import type { Found } from './trace.ts';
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
 * Cuts what is affected in one revision, sorted by distance and ID, at the limits. `truncated` holds
 * the IDs that one that was cut depends on directly. When both limits are exceeded, the entity limit
 * is the one that is named, because the walk would have stopped there (FR-20).
 */
export function cutAffected(
  revision: Revision,
  graph: DependencyGraph,
  affected: readonly Found[],
  { maxDepth, maxEntities }: ImpactLimits,
): { kept: Found[]; truncated: ReadonlySet<string>; limitations: ReportLimitation[] } {
  const near = affected.filter(({ distance }) => distance <= maxDepth);
  const kept = near.slice(0, maxEntities);
  if (kept.length === affected.length) return { kept, truncated: new Set(), limitations: [] };

  // Nothing in a test file is affected, so no link from one is seen here.
  const truncated = new Set<string>();
  for (const { entityId } of affected.slice(kept.length)) {
    for (const { targetId } of graph.outgoing(entityId)) truncated.add(targetId);
  }
  return {
    kept,
    truncated,
    limitations: [
      kept.length < near.length
        ? {
            code: 'IMPACT_ENTITY_LIMIT',
            message: `Impact in ${revision} is cut at the limit of ${maxEntities} entities.`,
            revisions: [revision],
          }
        : {
            code: 'IMPACT_DEPTH_LIMIT',
            message: `Impact in ${revision} is cut at the depth limit of ${maxDepth}.`,
            revisions: [revision],
          },
    ],
  };
}

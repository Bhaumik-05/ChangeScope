import type { ChangedEntity, Dependency, Impact, RepositoryIndex, Revision } from '@cs/contracts';
import { buildGraph } from '../graph/build-graph.ts';
import { compareLimitations, compareRanges } from '../order.ts';
import { combineAffected } from './affected.ts';
import { cutAffected, limitsFrom } from './limits.ts';
import { affectedIn, nearestChanges, trace } from './trace.ts';
import type { ImpactInput, ImpactLimits, ImpactResult } from './types.ts';
import { unfollowedCallers } from './unfollowed.ts';

/** Whether a file or document was renamed and nothing else is known to have changed in it. */
const isOnlyRenamed = ({ detailKinds, fallbackReason }: ChangedEntity) =>
  detailKinds.length === 1 && detailKinds[0] === 'renamed' && fallbackReason === undefined;

/**
 * The entities where impact starts in one revision: each changed one that exists in it (FR-20),
 * except a file that was only renamed.
 */
function startsIn(revision: Revision, changed: readonly ChangedEntity[]): string[] {
  return changed.flatMap((each) =>
    isOnlyRenamed(each) ? [] : (each[revision === 'base' ? 'baseId' : 'headId'] ?? []),
  );
}

/** The same bytes for a link whatever the order of its evidence (NFR-04). */
const withSortedEvidence = (link: Dependency): Dependency => ({
  ...link,
  evidence: [...link.evidence].sort(compareRanges),
});

function impactsIn(
  revision: Revision,
  index: RepositoryIndex,
  changed: readonly ChangedEntity[],
  limits: ImpactLimits,
) {
  const graph = buildGraph(index);
  const starts = startsIn(revision, changed);
  const nearest = nearestChanges(graph, starts);
  // Paths are made after the cut: those of a deep graph would not fit in memory.
  const { kept, truncated, limitations } = cutAffected(
    revision,
    graph,
    affectedIn(nearest),
    limits,
  );
  return {
    impacts: trace(graph, nearest, kept).map(
      ({ entityId, steps, causes }): Impact => ({
        entityId,
        revision,
        revisionSha: index.commitSha,
        distance: steps.length,
        inferred: steps.some((step) => step.status === 'inferred'),
        truncated: truncated.has(entityId),
        evidencePath: { steps: steps.map(withSortedEvidence) },
        causedBy: [...causes],
      }),
    ),
    limitations: [
      ...limitations,
      ...unfollowedCallers(revision, graph, [...starts, ...kept.map(({ entityId }) => entityId)]),
    ],
  };
}

/**
 * What the changes between two revisions may affect, with an evidence path for each entity (FR-20,
 * FR-21). Base and head are walked apart, so no path has links of both. The limits apply to each of
 * them, and one that is not a whole number of at least 1 fails with `INVALID_LIMIT`.
 */
export function analyzeImpact(
  input: ImpactInput,
  limits: Partial<ImpactLimits> = {},
): ImpactResult {
  const { base, head, changes } = input;
  const { changedEntities } = changes;
  const applied = limitsFrom(limits);
  const inBase = impactsIn('base', base.index, changedEntities, applied);
  const inHead = impactsIn('head', head.index, changedEntities, applied);
  const impacts = [...inBase.impacts, ...inHead.impacts];
  return {
    impacts,
    affected: combineAffected(input, impacts),
    limitations: [...inBase.limitations, ...inHead.limitations].sort(compareLimitations),
  };
}

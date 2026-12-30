import type { ChangedEntity, Impact, RepositoryIndex, Revision } from '@cs/contracts';
import { buildGraph } from '../graph/build-graph.ts';
import { trace } from './trace.ts';
import type { ImpactInput, ImpactResult } from './types.ts';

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

function impactsIn(
  revision: Revision,
  index: RepositoryIndex,
  changed: readonly ChangedEntity[],
): Impact[] {
  return trace(buildGraph(index), startsIn(revision, changed))
    .map(({ entityId, steps, causes }) => ({
      entityId,
      revision,
      revisionSha: index.commitSha,
      distance: steps.length,
      inferred: steps.some((step) => step.status === 'inferred'),
      truncated: false,
      evidencePath: { steps },
      causedBy: [...causes],
    }))
    .sort((a, b) => a.distance - b.distance || (a.entityId < b.entityId ? -1 : 1));
}

/**
 * What the changes between two revisions may affect, with an evidence path for each entity (FR-20,
 * FR-21). Base and head are walked apart, so no path has links of both.
 */
export function analyzeImpact({ base, head, changes }: ImpactInput): ImpactResult {
  const { changedEntities } = changes;
  return {
    impacts: [
      ...impactsIn('base', base.index, changedEntities),
      ...impactsIn('head', head.index, changedEntities),
    ],
    limitations: [],
  };
}

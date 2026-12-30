import type { Impact, Limitation } from '@cs/contracts';
import type { ChangeInput, ChangeResult } from '../change/types.ts';

/** Both indexed revisions and what changed between them: the result of `compareRevisions`. */
export interface ImpactInput extends ChangeInput {
  changes: ChangeResult;
}

/** Whole numbers of at least 1. Each applies to one revision. */
export interface ImpactLimits {
  /** The largest distance of an impact. Default 10. */
  maxDepth: number;
  /** The largest number of impacts. Default 5,000. */
  maxEntities: number;
}

export interface ImpactResult {
  /** Sorted by revision (base first), distance and `entityId`. */
  impacts: Impact[];
  limitations: Limitation[];
}

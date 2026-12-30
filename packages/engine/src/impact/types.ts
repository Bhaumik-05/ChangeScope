import type { Impact, Limitation } from '@cs/contracts';
import type { ChangeInput, ChangeResult } from '../change/types.ts';

/** Both indexed revisions and what changed between them: the result of `compareRevisions`. */
export interface ImpactInput extends ChangeInput {
  changes: ChangeResult;
}

export interface ImpactResult {
  /** Sorted by revision (base first), distance and `entityId`. */
  impacts: Impact[];
  limitations: Limitation[];
}

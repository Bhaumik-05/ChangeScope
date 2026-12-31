import type { Impact, Layer, ReportLimitation } from '@cs/contracts';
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

/** How an entity is affected in one revision. */
export type Reach = Pick<Impact, 'distance' | 'inferred'>;

/** An entity that is an impact in at least one revision. `key` and `layer` are those in head, if any. */
export interface AffectedEntity {
  key: string;
  layer: Layer;
  /** The entity in each revision where it exists, also where it is no impact. */
  baseId?: string;
  headId?: string;
  /** Absent where the entity is no impact. */
  base?: Reach;
  head?: Reach;
  /** Whether it uses a changed entity itself, in either revision. */
  direct: boolean;
}

export interface ImpactResult {
  /** Sorted by revision (base first), distance and `entityId`. */
  impacts: Impact[];
  /** Grouped by layer in the order of `LayerSchema`, then sorted by `key`, `baseId` and `headId`. */
  affected: AffectedEntity[];
  /** Each has the one revision that it is about. */
  limitations: ReportLimitation[];
}

import type { ScoreFactor } from '@cs/contracts';

/** How the measured value of a factor becomes points: `min(value / divisor, 1) * maximum`. */
export interface Weight {
  score: ScoreFactor['score'];
  divisor: number;
  /** The weight of SRS §3.6 times 100. */
  maximum: number;
}

/**
 * The scoring rules of SRS §3.6, in the order in which a report lists them. All are whole numbers.
 * A change here, or to what a factor counts, raises `ENGINE_VERSION`.
 */
export const WEIGHTS = {
  AFFECTED_ENTITIES: { score: 'structural-impact', divisor: 50, maximum: 35 },
  DIRECT_DEPENDENTS: { score: 'structural-impact', divisor: 20, maximum: 25 },
  IMPACT_DISTANCE: { score: 'structural-impact', divisor: 6, maximum: 20 },
  LAYERS_REACHED: { score: 'structural-impact', divisor: 3, maximum: 20 },
  STRUCTURAL_IMPACT: { score: 'heuristic-risk', divisor: 100, maximum: 50 },
  CHANGED_INTERFACES: { score: 'heuristic-risk', divisor: 5, maximum: 20 },
  ADDED_COMPLEXITY: { score: 'heuristic-risk', divisor: 10, maximum: 20 },
  DEPENDENCY_CYCLE: { score: 'heuristic-risk', divisor: 1, maximum: 10 },
} as const satisfies Record<string, Weight>;

export type FactorCode = keyof typeof WEIGHTS;

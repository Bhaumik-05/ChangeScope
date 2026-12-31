import { type ScoreFactor, ScoreFactorSchema } from '@cs/contracts';
import { expect } from 'vitest';
import type { ImpactInput } from '../../src/index.ts';
import { scoreChanges } from '../../src/score/factors.ts';
import { analyze } from '../impact/helpers.ts';

/** Every factor by its score, in the order of the table of the spec. */
const CODES = {
  'structural-impact': [
    'AFFECTED_ENTITIES',
    'DIRECT_DEPENDENTS',
    'IMPACT_DISTANCE',
    'LAYERS_REACHED',
  ],
  'heuristic-risk': [
    'STRUCTURAL_IMPACT',
    'CHANGED_INTERFACES',
    'ADDED_COMPLEXITY',
    'DEPENDENCY_CYCLE',
  ],
};

const hundredths = (points: number) => Math.round(points * 100);

/** Scores a comparison, and checks what holds for the factors of every test. */
export function score(input: ImpactInput) {
  const scores = scoreChanges(input, analyze(input).affected);
  const { scoreFactors, structuralImpactScore, heuristicRiskScore } = scores;

  for (const factor of scoreFactors) {
    expect(ScoreFactorSchema.safeParse(factor).success).toBe(true);
    expect(factor.contribution).toBe(hundredths(factor.contribution) / 100);
  }
  expect(scoreFactors.map((factor) => [factor.score, factor.code])).toEqual(
    Object.entries(CODES).flatMap(([name, codes]) => codes.map((code) => [name, code])),
  );
  const total = (name: ScoreFactor['score']) =>
    scoreFactors
      .filter((factor) => factor.score === name)
      .reduce((sum, { contribution }) => sum + hundredths(contribution), 0) / 100;
  expect(structuralImpactScore).toBe(total('structural-impact'));
  expect(heuristicRiskScore).toBe(total('heuristic-risk'));

  return {
    structuralImpactScore,
    heuristicRiskScore,
    /** `[value, contribution]` by code. */
    factors: Object.fromEntries(
      scoreFactors.map(({ code, value, contribution }) => [code, [value, contribution]]),
    ),
    scoreFactors,
  };
}

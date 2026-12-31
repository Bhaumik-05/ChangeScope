import { type ScoreFactor, ScoreFactorSchema } from '@cs/contracts';
import { expect } from 'vitest';
import { assembleReport, type ImpactInput } from '../../src/index.ts';
import type { Scores } from '../../src/score/factors.ts';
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

/** Eight factors in the order of the table, whose points add up to the scores (F08 AC13). */
export function checkScores({
  scoreFactors,
  structuralImpactScore,
  heuristicRiskScore,
}: Scores): void {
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
}

/** `[value, contribution]` by code. */
export const pointsByCode = (scoreFactors: readonly ScoreFactor[]) =>
  Object.fromEntries(
    scoreFactors.map(({ code, value, contribution }) => [code, [value, contribution]]),
  );

/**
 * The scores in the report of a comparison, with what holds for the factors of every test. A report
 * that does not match the contract is an error (AC13).
 */
export function score(input: ImpactInput) {
  const [base, head] = [input.base.index.commitSha, input.head.index.commitSha];
  const revisions = { requestedBaseSha: base, effectiveBaseSha: base, headSha: head };
  const scores = assembleReport({ ...input, revisions }, analyze(input));
  checkScores(scores);
  const { structuralImpactScore, heuristicRiskScore, scoreFactors } = scores;
  return {
    structuralImpactScore,
    heuristicRiskScore,
    scoreFactors,
    factors: pointsByCode(scoreFactors),
  };
}

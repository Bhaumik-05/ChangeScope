import { type AnalysisReport, AnalysisReportSchema } from '@cs/contracts';
import { expect } from 'vitest';
import {
  analyzeRevisions,
  assembleReport,
  type ImpactInput,
  type ImpactLimits,
} from '../../src/index.ts';
import { analyze } from '../impact/helpers.ts';
import { checkScores } from '../score/helpers.ts';

/** Every string of a value, at any depth. */
function stringsIn(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  return typeof value === 'object' && value !== null ? Object.values(value).flatMap(stringsIn) : [];
}

/** The lists of entities hold every ID that the rest of the report names, sorted, and no other. */
function checkEntities({ baseEntities, headEntities, ...rest }: AnalysisReport): void {
  const named = [...new Set(stringsIn(rest))].sort();
  const idsOf = (sha: string) => named.filter((each) => each.startsWith(`${sha}:`));
  const { effectiveBaseSha, headSha } = rest;
  expect(headEntities.map(({ id }) => id)).toEqual(idsOf(headSha));
  // Of one commit compared with itself, only head has unresolved references.
  expect(baseEntities.map(({ id }) => id)).toEqual(
    effectiveBaseSha === headSha ? [] : idsOf(effectiveBaseSha),
  );
}

/**
 * What holds for every report of every test: the contract, also as JSON, the scores (AC13) and the
 * entities (AC15).
 */
function checked(report: AnalysisReport): AnalysisReport {
  expect(AnalysisReportSchema.parse(JSON.parse(JSON.stringify(report)))).toEqual(report);
  checkScores(report);
  checkEntities(report);
  return report;
}

/** The checked report of two revisions of a repository. */
export const reportOf = async (...args: Parameters<typeof analyzeRevisions>) =>
  checked(await analyzeRevisions(...args));

/** The checked report of a comparison that is written by hand. */
export function reportOfInput(input: ImpactInput, limits?: Partial<ImpactLimits>): AnalysisReport {
  const [base, head] = [input.base.index.commitSha, input.head.index.commitSha];
  const revisions = { requestedBaseSha: base, effectiveBaseSha: base, headSha: head };
  return checked(assembleReport({ ...input, revisions }, analyze(input, limits)));
}

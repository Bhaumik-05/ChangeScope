import { type AnalysisReport, AnalysisReportSchema } from '@cs/contracts';
import { expect } from 'vitest';
import { analyzeRevisions, assembleReport, type ImpactInput } from '../../src/index.ts';
import { analyze } from '../impact/helpers.ts';
import { checkScores } from '../score/helpers.ts';

/** What holds for every report of every test (AC13): the contract, also as JSON, and the scores. */
function checked(report: AnalysisReport): AnalysisReport {
  expect(AnalysisReportSchema.parse(JSON.parse(JSON.stringify(report)))).toEqual(report);
  checkScores(report);
  return report;
}

/** The checked report of two revisions of a repository. */
export const reportOf = async (...args: Parameters<typeof analyzeRevisions>) =>
  checked(await analyzeRevisions(...args));

/** The checked report of a comparison that is written by hand. */
export function reportOfInput(input: ImpactInput): AnalysisReport {
  const [base, head] = [input.base.index.commitSha, input.head.index.commitSha];
  const revisions = { requestedBaseSha: base, effectiveBaseSha: base, headSha: head };
  return checked(assembleReport({ ...input, revisions }, analyze(input)));
}

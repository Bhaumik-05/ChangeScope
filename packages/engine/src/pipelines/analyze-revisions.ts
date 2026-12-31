import type { AnalysisReport } from '@cs/contracts';
import { analyzeImpact } from '../impact/analyze-impact.ts';
import type { ImpactLimits } from '../impact/types.ts';
import { assembleReport } from './assemble-report.ts';
import { compareRevisions } from './compare-revisions.ts';

/**
 * The report of what changed between the merge base of two refs and the head, and what that may
 * affect (FR-22). An error of any stage is passed on, and there is no report.
 */
export async function analyzeRevisions(
  repositoryPath: string,
  baseRef: string,
  headRef: string,
  limits: Partial<ImpactLimits> = {},
): Promise<AnalysisReport> {
  const comparison = await compareRevisions(repositoryPath, baseRef, headRef);
  return assembleReport(comparison, analyzeImpact(comparison, limits));
}

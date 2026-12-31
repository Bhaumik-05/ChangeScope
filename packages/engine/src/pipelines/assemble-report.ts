import {
  type AnalysisReport,
  AnalysisReportSchema,
  type Impact,
  type ReportEntity,
  type ReportLimitation,
  type RepositoryIndex,
} from '@cs/contracts';
import type { Revisions } from '../git/revisions.ts';
import type { ImpactInput, ImpactResult } from '../impact/types.ts';
import { compare, compareLimitations } from '../order.ts';
import { scoreChanges } from '../score/factors.ts';
import { ENGINE_VERSION } from '../version.ts';
import { checkOutput } from './check-output.ts';

/** Until F09 fills the lists of tests. */
const TESTS_NOT_ANALYZED: ReportLimitation = {
  code: 'TESTS_NOT_ANALYZED',
  message:
    'Test recommendation is not available yet, so an empty list does not mean that no tests are needed.',
};

/** Every entity that an impact names: itself, its causes and both ends of each step. */
const idsOfImpact = ({ entityId, causedBy, evidencePath }: Impact) => [
  entityId,
  ...causedBy,
  ...evidencePath.steps.flatMap(({ sourceId, targetId }) => [sourceId, targetId]),
];

/** The entities of one revision that the report refers to (NFR-06), without their signature (NFR-02). */
function entitiesOf(
  { entities }: RepositoryIndex,
  ids: readonly (string | undefined)[],
): ReportEntity[] {
  const named = new Set(ids);
  return entities
    .filter(({ id }) => named.has(id))
    .map(({ signature: _, ...entity }) => entity)
    .sort((a, b) => compare(a.id, b.id));
}

/**
 * Puts what changed, what it affects, the scores and what could not be done in one report (FR-22).
 * It holds no source text. A result that does not match the contract is `INVALID_STAGE_OUTPUT`.
 */
export function assembleReport(
  input: ImpactInput & { revisions: Revisions },
  { impacts, affected, limitations }: ImpactResult,
): AnalysisReport {
  const { revisions, base, head, diff, changes } = input;
  const { changedEntities } = changes;
  const impactIds = (revision: Impact['revision']) =>
    impacts.filter((impact) => impact.revision === revision).flatMap(idsOfImpact);
  const unresolvedReferences = head.index.unresolvedReferences.map(
    ({ expression: _, ...reference }) => reference,
  );

  const candidate: AnalysisReport = {
    ...revisions,
    engineVersion: ENGINE_VERSION,
    baseEntities: entitiesOf(base.index, [
      ...changedEntities.map(({ baseId }) => baseId),
      ...impactIds('base'),
    ]),
    headEntities: entitiesOf(head.index, [
      ...changedEntities.map(({ headId }) => headId),
      ...impactIds('head'),
      ...unresolvedReferences.flatMap((each) => [each.sourceId, ...each.candidateTargetIds]),
    ]),
    unresolvedReferences,
    changedEntities,
    impacts,
    testFiles: [],
    testMappings: [],
    testRecommendations: [],
    ...scoreChanges(input, affected),
    limitations: [
      TESTS_NOT_ANALYZED,
      ...diff.limitations,
      ...changes.limitations,
      ...base.index.diagnostics.map((each): ReportLimitation => ({ ...each, revisions: ['base'] })),
      ...head.index.diagnostics.map((each): ReportLimitation => ({ ...each, revisions: ['head'] })),
      ...limitations,
    ].sort(compareLimitations),
  };
  return checkOutput('report', AnalysisReportSchema.safeParse(candidate));
}

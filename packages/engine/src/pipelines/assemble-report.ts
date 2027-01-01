import {
  type AnalysisReport,
  AnalysisReportSchema,
  type Impact,
  type ReportEntity,
  type ReportLimitation,
  type ReportUnresolvedReference,
  type RepositoryIndex,
} from '@cs/contracts';
import type { Revisions } from '../git/revisions.ts';
import type { ImpactInput, ImpactResult } from '../impact/types.ts';
import {
  compare,
  compareChanges,
  compareImpacts,
  compareLimitations,
  compareUnresolved,
  limitationKey,
  sortCandidates,
} from '../order.ts';
import { scoreChanges } from '../score/factors.ts';
import { recommendTests } from '../tests/recommend.ts';
import { ENGINE_VERSION } from '../version.ts';
import { checkOutput } from './check-output.ts';
import { DANGLING_DEPENDENCY } from './stages.ts';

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
 * The unresolved references of the head index in its order, without their expression (NFR-02). F05
 * does not check the candidates, so one without an entity is left out here, with a limitation.
 */
function unresolvedOf({ entities, unresolvedReferences }: RepositoryIndex) {
  const byId = new Map(entities.map((entity) => [entity.id, entity]));
  const limitations: ReportLimitation[] = [];
  const references = unresolvedReferences
    .map(sortCandidates)
    .sort(
      (a, b) =>
        compareUnresolved(a, b) ||
        // Without the expression, the order of equal ones must not come from the input.
        compare(a.reason, b.reason) ||
        compare(a.candidateTargetIds.join('\n'), b.candidateTargetIds.join('\n')),
    )
    .map(({ expression: _, ...reference }): ReportUnresolvedReference => {
      const candidateTargetIds = reference.candidateTargetIds.filter((id) => byId.has(id));
      if (candidateTargetIds.length < reference.candidateTargetIds.length) {
        const path = byId.get(reference.sourceId)?.path;
        limitations.push({
          code: DANGLING_DEPENDENCY,
          message:
            'At least one candidate of an unresolved reference was left out because it is not an entity of this revision.',
          ...(path !== undefined && { path }),
          range: reference.range,
          revisions: ['head'],
        });
      }
      return { ...reference, candidateTargetIds };
    });
  return { references, limitations };
}

/** The diagnostics of both indexes. One that is equal in both is listed once, with both revisions. */
function diagnosticsOf(base: RepositoryIndex, head: RepositoryIndex): ReportLimitation[] {
  const inBase = new Set(base.diagnostics.map(limitationKey));
  const inHead = new Set(head.diagnostics.map(limitationKey));
  return [
    ...base.diagnostics.map((each): ReportLimitation => {
      return { ...each, revisions: inHead.has(limitationKey(each)) ? ['base', 'head'] : ['base'] };
    }),
    ...head.diagnostics
      .filter((each) => !inBase.has(limitationKey(each)))
      .map((each): ReportLimitation => ({ ...each, revisions: ['head'] })),
  ];
}

/** Lists equal entries once, in the order of F05. Of equal ones there, absent `revisions` is first. */
function sortedLimitations(limitations: readonly ReportLimitation[]): ReportLimitation[] {
  const revisionsOf = ({ revisions }: ReportLimitation) => revisions?.join() ?? '';
  const unique = new Map(
    limitations.map((each) => [`${revisionsOf(each)} ${limitationKey(each)}`, each]),
  );
  return [...unique.values()].sort(
    (a, b) => compareLimitations(a, b) || compare(revisionsOf(a), revisionsOf(b)),
  );
}

/**
 * Puts what changed, what it affects, the tests to run, the scores and what could not be done in one
 * report (FR-22, FR-25).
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
  const unresolved = unresolvedOf(head.index);
  const { limitations: testLimitations, ...tests } = recommendTests(input, impacts);
  // The ID of a recommendation is that of a mapping or of a changed entity.
  const testIds = [
    ...tests.testMappings.map(({ entityId }) => entityId),
    ...tests.entitiesWithoutTests,
  ];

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
      ...testIds,
      ...unresolved.references.flatMap((each) => [each.sourceId, ...each.candidateTargetIds]),
    ]),
    unresolvedReferences: unresolved.references,
    changedEntities: changedEntities
      .map((each) => ({ ...each, detailKinds: [...each.detailKinds].sort(compare) }))
      .sort(compareChanges),
    impacts: [...impacts].sort(compareImpacts),
    testFiles: [...head.testFiles].sort((a, b) => compare(a.path, b.path)),
    ...tests,
    ...scoreChanges(input, affected),
    limitations: sortedLimitations([
      ...testLimitations,
      ...diff.limitations,
      ...changes.limitations,
      ...diagnosticsOf(base.index, head.index),
      ...limitations,
      ...unresolved.limitations,
    ]),
  };
  return checkOutput('report', AnalysisReportSchema.safeParse(candidate));
}

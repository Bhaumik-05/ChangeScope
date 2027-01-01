import { z } from 'zod';
import { LimitationSchema } from './error.ts';
import {
  checkEntityDetails,
  DependencySchema,
  EntityDetailsSchema,
  EntityKindSchema,
  LayerSchema,
  ResolutionStatusSchema,
} from './index-types.ts';
import { RangeSchema } from './position.ts';

/*
 * A report holds names, locations and hashes only (NFR-02). Its entity and unresolved reference
 * have no `signature` or `expression`, and every object is strict, so a copied-source field is
 * rejected at any depth. `Dependency` carries only a rule, a status and ranges, so it is reused.
 */

const nonEmpty = z.string().min(1);
const commitSha = z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/);
const score = z.number().min(0).max(100);

export const ChangeKindSchema = z.enum(['added', 'modified', 'deleted']);
export type ChangeKind = z.infer<typeof ChangeKindSchema>;

export const RevisionSchema = z.enum(['base', 'head']);
export type Revision = z.infer<typeof RevisionSchema>;

export const ReportEntitySchema = z
  .strictObject({
    id: nonEmpty,
    key: nonEmpty,
    kind: EntityKindSchema,
    name: nonEmpty,
    qualifiedName: nonEmpty,
    layer: LayerSchema,
    package: nonEmpty,
    path: nonEmpty,
    range: RangeSchema,
    exported: z.boolean(),
    complexity: z.int().min(0).optional(),
    contentHash: nonEmpty,
    details: EntityDetailsSchema.optional(),
  })
  .superRefine(checkEntityDetails);
export type ReportEntity = z.infer<typeof ReportEntitySchema>;

export const ReportUnresolvedReferenceSchema = z.strictObject({
  sourceId: nonEmpty,
  reason: nonEmpty,
  range: RangeSchema,
  candidateTargetIds: z.array(nonEmpty),
});
export type ReportUnresolvedReference = z.infer<typeof ReportUnresolvedReferenceSchema>;

/** An added entity has only `headId`, a deleted one only `baseId`. */
export const ChangedEntitySchema = z.strictObject({
  key: nonEmpty,
  changeKind: ChangeKindSchema,
  detailKinds: z.array(nonEmpty),
  baseId: nonEmpty.optional(),
  headId: nonEmpty.optional(),
  baseRange: RangeSchema.optional(),
  headRange: RangeSchema.optional(),
  complexityChange: z.int().optional(),
  fallbackReason: nonEmpty.optional(),
});
export type ChangedEntity = z.infer<typeof ChangedEntitySchema>;

/** The steps are dependencies, so an unresolved candidate cannot be one (SRS §3.3). */
export const EvidencePathSchema = z.strictObject({
  steps: z.array(DependencySchema),
});
export type EvidencePath = z.infer<typeof EvidencePathSchema>;

export const ImpactSchema = z.strictObject({
  entityId: nonEmpty,
  revision: RevisionSchema,
  revisionSha: commitSha,
  distance: z.int().min(1),
  inferred: z.boolean(),
  truncated: z.boolean(),
  evidencePath: EvidencePathSchema,
  /** IDs, in this revision, of the nearest changed entities that cause it. */
  causedBy: z.array(nonEmpty).min(1),
});
export type Impact = z.infer<typeof ImpactSchema>;

export const TestFileSchema = z.strictObject({
  path: nonEmpty,
  framework: nonEmpty,
  package: nonEmpty,
});
export type TestFile = z.infer<typeof TestFileSchema>;

/** Kept out of impact traversal (SRS §3.3). */
export const TestMappingSchema = z.strictObject({
  testPath: nonEmpty,
  entityId: nonEmpty,
  evidence: RangeSchema,
  status: ResolutionStatusSchema,
});
export type TestMapping = z.infer<typeof TestMappingSchema>;

export const TestRecommendationSchema = z.strictObject({
  testPath: nonEmpty,
  rank: z.int().min(1),
  reason: nonEmpty,
  distance: z.int().min(0),
  status: ResolutionStatusSchema,
  /** The entity of the best reason, in its revision. For a changed test file, one of its own. */
  entityId: nonEmpty,
});
export type TestRecommendation = z.infer<typeof TestRecommendationSchema>;

/** `value` is the measured number before any cap. The other two are points of the `score` (FR-22). */
export const ScoreFactorSchema = z
  .strictObject({
    score: z.enum(['structural-impact', 'heuristic-risk']),
    code: nonEmpty,
    value: z.number(),
    contribution: z.number().min(0),
    maximum: z.number(),
  })
  .refine((factor) => factor.contribution <= factor.maximum, {
    path: ['contribution'],
    message: 'A contribution is at most its maximum.',
  });
export type ScoreFactor = z.infer<typeof ScoreFactorSchema>;

/** A limitation and the revisions it is about. Without `revisions` it is about the comparison. */
export const ReportLimitationSchema = LimitationSchema.extend({
  revisions: z
    .union([
      z.tuple([z.literal('base')]),
      z.tuple([z.literal('head')]),
      z.tuple([z.literal('base'), z.literal('head')]),
    ])
    .optional(),
});
export type ReportLimitation = z.infer<typeof ReportLimitationSchema>;

export const AnalysisReportSchema = z.strictObject({
  requestedBaseSha: commitSha,
  effectiveBaseSha: commitSha,
  headSha: commitSha,
  engineVersion: nonEmpty,
  baseEntities: z.array(ReportEntitySchema),
  headEntities: z.array(ReportEntitySchema),
  unresolvedReferences: z.array(ReportUnresolvedReferenceSchema),
  changedEntities: z.array(ChangedEntitySchema),
  impacts: z.array(ImpactSchema),
  testFiles: z.array(TestFileSchema),
  testMappings: z.array(TestMappingSchema),
  testRecommendations: z.array(TestRecommendationSchema),
  /** IDs of the changed and affected entities with no known test, which does not mean untested. */
  entitiesWithoutTests: z.array(nonEmpty),
  structuralImpactScore: score,
  heuristicRiskScore: score,
  scoreFactors: z.array(ScoreFactorSchema),
  limitations: z.array(ReportLimitationSchema),
});
export type AnalysisReport = z.infer<typeof AnalysisReportSchema>;

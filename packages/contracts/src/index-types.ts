import { z } from 'zod';
import { LimitationSchema } from './error.ts';
import { RangeSchema } from './position.ts';
import { FragmentSchema } from './source-text.ts';

export const EntityKindSchema = z.enum([
  'file',
  'package',
  'function',
  'class',
  'method',
  'variable',
  'interface',
  'type',
  'component',
  'hook',
  'endpoint',
  'schema',
  'model',
  'collection',
  'document',
  'style-rule',
  'selector',
]);
export type EntityKind = z.infer<typeof EntityKindSchema>;

export const LayerSchema = z.enum(['client', 'server', 'shared', 'test', 'unclassified']);
export type Layer = z.infer<typeof LayerSchema>;

export const DependencyTypeSchema = z.enum([
  'IMPORTS',
  'CALLS',
  'REFERENCES',
  'RENDERS',
  'USES_HOOK',
  'LOADS_SCRIPT',
  'LOADS_STYLE',
  'USES_STYLE',
  'REQUESTS',
  'HANDLED_BY',
  'USES_MIDDLEWARE',
  'READS',
  'WRITES',
  'USES_SCHEMA',
]);
export type DependencyType = z.infer<typeof DependencyTypeSchema>;

/** A dependency is resolved or inferred. An unresolved match is an `UnresolvedReference`. */
export const ResolutionStatusSchema = z.enum(['resolved', 'inferred']);
export type ResolutionStatus = z.infer<typeof ResolutionStatusSchema>;

const nonEmpty = z.string().min(1);
const commitSha = z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/);

export const SourceFileSchema = z.strictObject({
  path: nonEmpty,
  package: nonEmpty,
  fileType: nonEmpty,
  role: nonEmpty,
  roleEvidence: z.array(z.string()),
  contentHash: nonEmpty,
  skipReason: z.string().optional(),
});
export type SourceFile = z.infer<typeof SourceFileSchema>;

export const EndpointDetailsSchema = z.strictObject({
  type: z.literal('endpoint'),
  httpMethod: nonEmpty,
  pathTemplate: nonEmpty,
});
export const DataAccessDetailsSchema = z.strictObject({
  type: z.literal('data-access'),
  modelOrCollection: nonEmpty,
});
export const StyleDetailsSchema = z.strictObject({
  type: z.literal('style'),
  selector: nonEmpty,
});
export const EntityDetailsSchema = z.discriminatedUnion('type', [
  EndpointDetailsSchema,
  DataAccessDetailsSchema,
  StyleDetailsSchema,
]);
export type EntityDetails = z.infer<typeof EntityDetailsSchema>;

/** The details an entity of each kind must have. Other kinds have none. */
const detailsOfKind: Partial<Record<EntityKind, EntityDetails['type']>> = {
  endpoint: 'endpoint',
  model: 'data-access',
  collection: 'data-access',
  'style-rule': 'style',
  selector: 'style',
};

/** Adds an issue when an entity's details do not match its kind. Shared with the report's entity. */
export function checkEntityDetails(
  entity: { kind: EntityKind; details?: EntityDetails | undefined },
  ctx: z.RefinementCtx,
): void {
  const expected = detailsOfKind[entity.kind];
  if (entity.details?.type !== expected) {
    ctx.addIssue({
      code: 'custom',
      path: ['details'],
      message:
        expected === undefined
          ? `A ${entity.kind} has no details.`
          : `A ${entity.kind} needs ${expected} details.`,
    });
  }
}

export const EntitySchema = z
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
    signature: FragmentSchema.optional(),
    exported: z.boolean(),
    complexity: z.int().min(0).optional(),
    contentHash: nonEmpty,
    details: EntityDetailsSchema.optional(),
  })
  .superRefine(checkEntityDetails);
export type Entity = z.infer<typeof EntitySchema>;

export const DependencySchema = z.strictObject({
  sourceId: nonEmpty,
  targetId: nonEmpty,
  type: DependencyTypeSchema,
  status: ResolutionStatusSchema,
  rule: nonEmpty,
  evidence: z.array(RangeSchema),
});
export type Dependency = z.infer<typeof DependencySchema>;

export const UnresolvedReferenceSchema = z.strictObject({
  sourceId: nonEmpty,
  expression: FragmentSchema,
  reason: nonEmpty,
  range: RangeSchema,
  candidateTargetIds: z.array(nonEmpty),
});
export type UnresolvedReference = z.infer<typeof UnresolvedReferenceSchema>;

export const RepositoryIndexSchema = z.strictObject({
  commitSha,
  engineVersion: nonEmpty,
  files: z.array(SourceFileSchema),
  entities: z.array(EntitySchema),
  dependencies: z.array(DependencySchema),
  unresolvedReferences: z.array(UnresolvedReferenceSchema),
  externalCallCount: z.int().min(0),
  diagnostics: z.array(LimitationSchema),
});
export type RepositoryIndex = z.infer<typeof RepositoryIndexSchema>;

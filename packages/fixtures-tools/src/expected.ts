import { DependencyTypeSchema, ResolutionStatusSchema } from '@cs/contracts';
import { z } from 'zod';

/*
 * The hand-written answer for a fixture. It names entities by key, because IDs hold a commit SHA,
 * and it leaves out ranges, hashes and ranks.
 */

const key = z.string().min(1);
const revision = z.enum(['base', 'head']);

const DependencySchema = z.strictObject({
  source: key,
  target: key,
  type: DependencyTypeSchema,
  status: ResolutionStatusSchema,
});

const RevisionSchema = z.strictObject({
  entities: z.array(key),
  dependencies: z.array(DependencySchema),
  unresolvedReferences: z.array(z.strictObject({ source: key, reason: z.string().min(1) })),
});

export const ExpectedResultSchema = z.strictObject({
  base: RevisionSchema,
  head: RevisionSchema,
  changedEntities: z.array(
    z.strictObject({ key, changeKind: z.enum(['added', 'modified', 'deleted']) }),
  ),
  impacts: z.array(
    z.strictObject({ key, revision, distance: z.int().min(1), inferred: z.boolean() }),
  ),
  recommendedTests: z.array(z.string().min(1)),
});
export type ExpectedResult = z.infer<typeof ExpectedResultSchema>;

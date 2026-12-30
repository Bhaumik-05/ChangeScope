import { type Impact, ImpactSchema, type RepositoryIndex } from '@cs/contracts';
import { expect } from 'vitest';
import { analyzeImpact, type ImpactInput } from '../../src/index.ts';

/** A comparison of two indexes that are written by hand, with what is changed between them. */
export function comparisonOf(
  base: RepositoryIndex,
  head: RepositoryIndex,
  changedEntities: ImpactInput['changes']['changedEntities'],
): ImpactInput {
  const revision = (index: RepositoryIndex) => ({ index, parsed: [], texts: new Map() });
  return {
    base: revision(base),
    head: revision(head),
    diff: { files: [], limitations: [] },
    changes: { changedEntities, limitations: [] },
  };
}

/** The path of an impact is one chain, from a cause to the entity, in one revision (AC5). */
function checkImpact(impact: Impact, { base, head }: ImpactInput) {
  const sha = (impact.revision === 'base' ? base : head).index.commitSha;
  const { steps } = impact.evidencePath;

  expect(ImpactSchema.safeParse(impact).success).toBe(true);
  expect(impact.revisionSha).toBe(sha);
  expect(steps).toHaveLength(impact.distance);
  expect(impact.causedBy).toContain(steps[0]?.targetId);
  expect(steps.at(-1)?.sourceId).toBe(impact.entityId);
  for (const [i, step] of steps.entries()) {
    if (i > 0) expect(step.targetId).toBe(steps[i - 1]?.sourceId);
  }
  const ids = [
    impact.entityId,
    ...impact.causedBy,
    ...steps.flatMap((s) => [s.sourceId, s.targetId]),
  ];
  for (const id of ids) expect(id.startsWith(`${sha}:`)).toBe(true);
  expect(impact.inferred).toBe(steps.some((step) => step.status === 'inferred'));
}

/** Analyzes the impact, and checks what holds for every impact of every test. */
export function analyze(input: ImpactInput) {
  const result = analyzeImpact(input);
  for (const impact of result.impacts) checkImpact(impact, input);
  return result;
}

import { detectChanges } from '../change/detect-changes.ts';
import { pairedEvidence } from '../change/evidence.ts';
import type { ChangeEvidence, ChangeResult } from '../change/types.ts';
import { type DiffResult, readDiff } from '../git/diff.ts';
import { type Revisions, resolveRevisions } from '../git/revisions.ts';
import { indexRevision } from './index-repository.ts';
import type { IndexedRevision } from './stages.ts';

export interface Comparison {
  revisions: Revisions;
  /** The effective base: the merge base of the requested base and the head. */
  base: IndexedRevision;
  head: IndexedRevision;
  diff: DiffResult;
  changes: ChangeResult;
  /** The texts of each entry of `changes.changedEntities`, in the same order. */
  evidence: ChangeEvidence[];
}

/** Indexes the merge base and the head separately, and detects what changed between them (F06). */
export async function compareRevisions(
  repositoryPath: string,
  baseRef: string,
  headRef: string,
): Promise<Comparison> {
  const revisions = resolveRevisions(repositoryPath, baseRef, headRef);
  const { effectiveBaseSha, headSha } = revisions;
  const base = await indexRevision(repositoryPath, effectiveBaseSha);
  const head = await indexRevision(repositoryPath, headSha);
  const diff = await readDiff(repositoryPath, effectiveBaseSha, headSha);
  const changes = await detectChanges({ base, head, diff });
  const evidence = await pairedEvidence({ base, head }, changes.changedEntities);
  return { revisions, base, head, diff, changes, evidence };
}

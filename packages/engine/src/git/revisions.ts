import { ChangeScopeError } from '@cs/contracts';
import { resolveCommit } from './resolve.ts';
import { runGit } from './run.ts';

export interface Revisions {
  requestedBaseSha: string;
  /** The merge base of the requested base and the head. */
  effectiveBaseSha: string;
  headSha: string;
}

/** Resolves a base and a head, and takes their merge base as the effective base (FR-07). */
export function resolveRevisions(
  repositoryPath: string,
  baseRef: string,
  headRef: string,
): Revisions {
  const requestedBaseSha = resolveCommit(repositoryPath, baseRef);
  const headSha = resolveCommit(repositoryPath, headRef);
  const run = runGit(repositoryPath, ['merge-base', requestedBaseSha, headSha]);
  // Git exits with 1 when the commits share no ancestor, and with more when it fails.
  if (run.status === 1) throw noMergeBase(repositoryPath);
  if (run.status !== 0) {
    throw new ChangeScopeError('GIT_FAILED', 'Git could not compare the two revisions.');
  }
  return { requestedBaseSha, effectiveBaseSha: run.stdout.trim(), headSha };
}

function noMergeBase(repositoryPath: string): ChangeScopeError {
  const shallow = runGit(repositoryPath, ['rev-parse', '--is-shallow-repository']);
  const why =
    shallow.stdout.trim() === 'true'
      ? ' The repository is shallow, so its history may be too short.'
      : '';
  return new ChangeScopeError('NO_MERGE_BASE', `The two revisions share no commit.${why}`);
}

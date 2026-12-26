import { ChangeScopeError } from '@cs/contracts';
import { runGit } from './run.ts';

const commitPattern = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

/** Resolves a ref to the full SHA of the commit it names. Nothing is checked out or run. */
export function resolveCommit(repositoryPath: string, ref: string): string {
  if (runGit(repositoryPath, ['rev-parse', '--git-dir']).status !== 0) {
    throw new ChangeScopeError('NOT_A_REPOSITORY', 'The path is not a Git repository.');
  }
  const invalid = new ChangeScopeError('INVALID_REVISION', 'The revision does not name a commit.');
  if (ref.startsWith('-')) throw invalid;

  const run = runGit(repositoryPath, [
    'rev-parse',
    '--verify',
    '--quiet',
    '--end-of-options',
    `${ref}^{commit}`,
  ]);
  const sha = run.stdout.trim();
  if (run.status !== 0 || !commitPattern.test(sha)) throw invalid;
  return sha;
}

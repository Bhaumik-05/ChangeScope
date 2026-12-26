import { ChangeScopeError } from '@cs/contracts';
import { runGit } from './run.ts';

const commitPattern = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

/** Resolves a ref to the full SHA of the commit it names. Nothing is checked out or run. */
export function resolveCommit(repositoryPath: string, ref: string): string {
  if (runGit(repositoryPath, ['rev-parse', '--git-dir']).status !== 0) {
    throw new ChangeScopeError('NOT_A_REPOSITORY', 'The path is not a Git repository.');
  }
  const invalid = new ChangeScopeError('INVALID_REVISION', 'The revision does not name a commit.');
  // A NUL byte cannot be part of an argument.
  if (ref.startsWith('-') || ref.includes('\0')) throw invalid;

  let run: ReturnType<typeof runGit>;
  try {
    run = runGit(repositoryPath, [
      'rev-parse',
      '--verify',
      '--quiet',
      '--end-of-options',
      `${ref}^{commit}`,
    ]);
  } catch (error) {
    // The system refuses a command line this long. Windows and Linux name it differently.
    const { code } = error as NodeJS.ErrnoException;
    if (code === 'ENAMETOOLONG' || code === 'E2BIG') throw invalid;
    throw error;
  }
  const sha = run.stdout.trim();
  if (run.status !== 0 || !commitPattern.test(sha)) throw invalid;
  return sha;
}

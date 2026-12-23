import { spawnSync } from 'node:child_process';
import { ChangeScopeError } from '@cs/contracts';

const commitPattern = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

/** The environment without the `GIT_*` variables, which could point Git at another repository. */
function cleanEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (!name.toUpperCase().startsWith('GIT_')) env[name] = value;
  }
  return env;
}

/** Runs Git with an argument list, never through a shell. Git's own text is not passed on. */
function git(repositoryPath: string, args: string[]) {
  const run = spawnSync('git', ['-C', repositoryPath, ...args], {
    encoding: 'utf8',
    env: cleanEnv(),
    windowsHide: true,
  });
  if (run.error !== undefined) {
    const code = (run.error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      throw new ChangeScopeError('GIT_NOT_FOUND', 'Git is not installed or is not on the PATH.');
    }
    throw run.error;
  }
  return { status: run.status, stdout: run.stdout };
}

/** Resolves a ref to the full SHA of the commit it names. Nothing is checked out or run. */
export function resolveCommit(repositoryPath: string, ref: string): string {
  if (git(repositoryPath, ['rev-parse', '--git-dir']).status !== 0) {
    throw new ChangeScopeError('NOT_A_REPOSITORY', 'The path is not a Git repository.');
  }
  const invalid = new ChangeScopeError('INVALID_REVISION', 'The revision does not name a commit.');
  if (ref.startsWith('-')) throw invalid;

  const run = git(repositoryPath, [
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

import { type SpawnSyncReturns, spawnSync } from 'node:child_process';
import { mkdtempSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ChangeScopeError } from '@cs/contracts';

// The one place the engine starts Git: an argument list, never a shell.

/**
 * The environment without the `GIT_*` variables, which could point Git at another repository.
 * A partial clone must not fetch a missing object.
 */
function cleanEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (!name.toUpperCase().startsWith('GIT_')) env[name] = value;
  }
  env.GIT_NO_LAZY_FETCH = '1';
  return env;
}

/**
 * Runs Git in a repository. Nothing the repository configures is run, and a replace ref does not
 * change what an object ID means. Git's own text is not passed on.
 */
export function runGit(repositoryPath: string, args: string[]) {
  const hooksFolder = mkdtempSync(join(tmpdir(), 'cs-nohooks-'));
  let run: SpawnSyncReturns<string>;
  try {
    run = spawnSync(
      'git',
      [
        '-C',
        repositoryPath,
        '--no-replace-objects',
        '-c',
        'core.fsmonitor=false',
        '-c',
        `core.hooksPath=${hooksFolder}`,
        ...args,
      ],
      { encoding: 'utf8', env: cleanEnv(), windowsHide: true },
    );
  } finally {
    // `rmdirSync`, because `rmSync` can delete nothing on Windows and report no error.
    rmdirSync(hooksFolder);
  }
  if (run.error !== undefined) {
    const code = (run.error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      throw new ChangeScopeError('GIT_NOT_FOUND', 'Git is not installed or is not on the PATH.');
    }
    throw run.error;
  }
  return { status: run.status, stdout: run.stdout };
}

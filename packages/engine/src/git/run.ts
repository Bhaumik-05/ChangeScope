import { spawn, spawnSync } from 'node:child_process';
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

/** Nothing the repository configures is run, and a replace ref does not change an object ID. */
function gitArguments(repositoryPath: string, hooksFolder: string, args: string[]): string[] {
  return [
    '-C',
    repositoryPath,
    '--no-replace-objects',
    '-c',
    'core.fsmonitor=false',
    '-c',
    `core.hooksPath=${hooksFolder}`,
    ...args,
  ];
}

const newHooksFolder = () => mkdtempSync(join(tmpdir(), 'cs-nohooks-'));

function startError(error: Error): Error {
  if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return error;
  return new ChangeScopeError('GIT_NOT_FOUND', 'Git is not installed or is not on the PATH.');
}

/** Runs a Git command with a short answer. Git's own text is not passed on. */
export function runGit(repositoryPath: string, args: string[]) {
  const hooksFolder = newHooksFolder();
  try {
    const run = spawnSync('git', gitArguments(repositoryPath, hooksFolder, args), {
      encoding: 'utf8',
      env: cleanEnv(),
      windowsHide: true,
    });
    if (run.error !== undefined) throw startError(run.error);
    return { status: run.status, stdout: run.stdout };
  } finally {
    // `rmdirSync`, because `rmSync` can delete nothing on Windows and report no error.
    rmdirSync(hooksFolder);
  }
}

/**
 * Runs a Git command whose answer is bytes of any length. `input` is written to it, and `variables`
 * are added to its environment.
 */
export async function readGit(
  repositoryPath: string,
  args: string[],
  input = '',
  variables: NodeJS.ProcessEnv = {},
): Promise<Buffer> {
  const hooksFolder = newHooksFolder();
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      const child = spawn('git', gitArguments(repositoryPath, hooksFolder, args), {
        env: { ...cleanEnv(), ...variables },
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true,
      });
      const chunks: Buffer[] = [];
      child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
      child.on('error', (error) => reject(startError(error)));
      child.on('close', (status) => {
        if (status === 0) resolve(Buffer.concat(chunks));
        else reject(new ChangeScopeError('GIT_FAILED', 'Git could not read the repository.'));
      });
      // Git may stop before it has read everything. Its status then says so.
      child.stdin.on('error', () => {});
      child.stdin.end(input);
    });
  } finally {
    rmdirSync(hooksFolder);
  }
}

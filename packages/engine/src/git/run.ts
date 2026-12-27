import { spawn, spawnSync } from 'node:child_process';
import {
  accessSync,
  constants,
  existsSync,
  mkdtempSync,
  realpathSync,
  rmdirSync,
  statSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, relative, resolve, sep } from 'node:path';
import { ChangeScopeError } from '@cs/contracts';

// The one place the engine starts Git: an argument list, never a shell.

const windows = process.platform === 'win32';

/** A full path. On Windows `\tools` and `C:tools` depend on the current drive or folder. */
const isFull = (folder: string) =>
  windows ? /^([a-z]:[\\/]|\\\\)/i.test(folder) : folder.startsWith('/');

/** The folder with links followed, so two spellings of one folder compare as equal. */
function realFolder(folder: string): string {
  try {
    return realpathSync.native(folder);
  } catch {
    return resolve(folder);
  }
}

/** Whether `path` is `folder` or lies in it. `relative` ignores case on Windows. */
function isInside(folder: string, path: string): boolean {
  const to = relative(folder, path);
  return to === '' || (to !== '..' && !to.startsWith(`..${sep}`) && !isFull(to));
}

/**
 * The top folder of the repository that holds `path`: the nearest folder with a `.git`. Without one,
 * as in a bare repository, the folder itself.
 */
function repositoryRoot(path: string): string {
  const given = realFolder(path);
  for (let folder = given; ; folder = dirname(folder)) {
    if (existsSync(join(folder, '.git'))) return folder;
    if (dirname(folder) === folder) return given;
  }
}

function isProgram(file: string): boolean {
  try {
    if (!windows) accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

const gitNotFound = () =>
  new ChangeScopeError('GIT_NOT_FOUND', 'Git is not installed or is not on the PATH.');

/**
 * The full path of Git, from `PATH`. A bare name could start a program of the analyzed repository:
 * Windows looks in the current folder first, and `PATH` may name it (NFR-01). So relative entries,
 * the current folder and all folders of the analyzed repository are passed over.
 */
function findGit(analyzedPath: string): string {
  const repository = repositoryRoot(analyzedPath);
  const current = realFolder('.');
  for (const written of (process.env.PATH ?? '').split(delimiter)) {
    const entry = windows ? written.replaceAll('"', '') : written;
    if (!isFull(entry)) continue;
    const folder = realFolder(entry);
    if (relative(current, folder) === '' || isInside(repository, folder)) continue;
    const file = join(folder, windows ? 'git.exe' : 'git');
    if (isProgram(file)) return file;
  }
  throw gitNotFound();
}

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
  return (error as NodeJS.ErrnoException).code === 'ENOENT' ? gitNotFound() : error;
}

/** Runs a Git command with a short answer. Git's own text is not passed on. */
export function runGit(repositoryPath: string, args: string[]) {
  const hooksFolder = newHooksFolder();
  try {
    const run = spawnSync(
      findGit(repositoryPath),
      gitArguments(repositoryPath, hooksFolder, args),
      {
        encoding: 'utf8',
        env: cleanEnv(),
        windowsHide: true,
      },
    );
    if (run.error !== undefined) throw startError(run.error);
    return { status: run.status, stdout: run.stdout };
  } finally {
    // `rmdirSync`, because `rmSync` can delete nothing on Windows and report no error.
    rmdirSync(hooksFolder);
  }
}

export interface ReadOptions {
  /** Added to the environment of Git. */
  variables?: NodeJS.ProcessEnv;
  /** Takes each piece of the answer as it comes. The result is then empty. */
  receive?: (piece: Buffer) => void;
  /** The repository being analyzed, when Git runs in another one. */
  analyzedPath?: string;
}

/**
 * Runs a Git command whose answer is bytes of any length, such as one too long to keep. `input` is
 * written to it.
 */
export async function readGit(
  repositoryPath: string,
  args: string[],
  input = '',
  { variables = {}, receive, analyzedPath = repositoryPath }: ReadOptions = {},
): Promise<Buffer> {
  const hooksFolder = newHooksFolder();
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      const child = spawn(findGit(analyzedPath), gitArguments(repositoryPath, hooksFolder, args), {
        env: { ...cleanEnv(), ...variables },
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true,
      });
      const chunks: Buffer[] = [];
      child.stdout.on('data', receive ?? ((chunk: Buffer) => chunks.push(chunk)));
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

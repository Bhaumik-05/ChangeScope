import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';

export interface FixtureRepo {
  /** A bare repository in a temporary folder. `HEAD` names the head commit. */
  path: string;
  baseSha: string;
  headSha: string;
  /** Deletes the temporary folder. */
  remove(): void;
}

// Every value that goes into a commit is fixed, so the SHAs never change.
const identity = {
  GIT_AUTHOR_NAME: 'ChangeScope Fixture',
  GIT_AUTHOR_EMAIL: 'fixture@changescope.invalid',
  GIT_COMMITTER_NAME: 'ChangeScope Fixture',
  GIT_COMMITTER_EMAIL: 'fixture@changescope.invalid',
};
// Seconds since 1970, in UTC: 1 and 2 January 2026.
const dates = { base: 1767225600, head: 1767312000 };

/**
 * The environment for Git: no inherited `GIT_*` variable, no system configuration and an empty
 * global one, so nothing on the developer's machine changes the result.
 */
function isolatedEnv(emptyConfig: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (!name.toUpperCase().startsWith('GIT_')) env[name] = value;
  }
  return { ...env, ...identity, GIT_CONFIG_GLOBAL: emptyConfig, GIT_CONFIG_NOSYSTEM: '1' };
}

/** The files under `folder`, as paths relative to it that use `/`. */
function filesUnder(folder: string, prefix = ''): string[] {
  return readdirSync(join(folder, prefix), { withFileTypes: true }).flatMap((entry) => {
    const path = posix.join(prefix, entry.name);
    if (entry.isDirectory()) return filesUnder(folder, path);
    if (entry.isFile()) return [path];
    throw new Error(`A fixture holds only files and folders: ${path}`);
  });
}

/** LF line endings, whatever the checkout on this machine used. Fixtures hold only text. */
function readWithLf(path: string): string {
  return readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
}

/** One commit in the input format of `git fast-import`, holding exactly the files of `folder`. */
function commitStream(folder: string, side: keyof typeof dates): Buffer {
  const who = (role: 'AUTHOR' | 'COMMITTER') =>
    `${identity[`GIT_${role}_NAME`]} <${identity[`GIT_${role}_EMAIL`]}> ${dates[side]} +0000`;
  const data = (text: string) => `data ${Buffer.byteLength(text)}\n${text}\n`;
  const files = filesUnder(folder).map(
    (path) => `M 100644 inline ${path}\n${data(readWithLf(join(folder, path)))}`,
  );
  // Each commit follows the one before it on the same branch, so `head` sits on top of `base`.
  return Buffer.from(
    [
      'commit refs/heads/main\n',
      `author ${who('AUTHOR')}\n`,
      `committer ${who('COMMITTER')}\n`,
      data(`${side}\n`),
      'deleteall\n',
      ...files,
    ].join(''),
  );
}

/**
 * Turns `fixture/base` and `fixture/head` into a Git repository with one commit each, `head` on top
 * of `base`. Git objects are written directly: nothing is checked out and no hook runs.
 */
export function buildFixtureRepo(fixture: string): FixtureRepo {
  const work = mkdtempSync(join(tmpdir(), 'cs-fixture-'));
  const remove = () => rmSync(work, { recursive: true, force: true });
  try {
    const emptyConfig = join(work, 'empty.gitconfig');
    writeFileSync(emptyConfig, '');
    const repo = join(work, 'repo.git');
    const env = isolatedEnv(emptyConfig);

    const git = (args: string[], input?: Buffer) => {
      const run = spawnSync('git', args, { encoding: 'utf8', env, input, windowsHide: true });
      if (run.error !== undefined) throw run.error;
      if (run.status !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr}`);
      return run.stdout.trim();
    };

    git(['init', '--quiet', '--bare', '--object-format=sha1', '--initial-branch=main', repo]);
    // One process writes every object, because starting Git once per file is slow on Windows.
    const stream = Buffer.concat(
      (['base', 'head'] as const).map((side) => commitStream(join(fixture, side), side)),
    );
    git(['--git-dir', repo, 'fast-import', '--quiet'], stream);
    const sha = (ref: string) => git(['--git-dir', repo, 'rev-parse', ref]);
    return { path: repo, baseSha: sha('main^'), headSha: sha('main'), remove };
  } catch (error) {
    remove();
    throw error;
  }
}

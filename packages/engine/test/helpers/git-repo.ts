import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Test repositories, written with `git fast-import`: nothing is checked out and no hook runs.

/** The text of a plain file, the target of a symlink, or the commit of a submodule. */
export type TestEntry = string | { symlink: string } | { submodule: string };

export interface TestRepo {
  /** A bare repository. `HEAD` names `main`. */
  path: string;
  /** A folder that `remove` deletes, for anything else a test makes. */
  work: string;
  /** Runs Git in the repository, with none of this machine's configuration. */
  git(...args: string[]): string;
  /**
   * Adds a commit to `branch` and returns its SHA. The files are added to those of the parent:
   * `from`, or the branch tip, or nothing for a new branch.
   */
  commit(branch: string, files: Record<string, TestEntry>, from?: string): string;
  remove(): void;
}

function isolatedEnv(emptyConfig: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (!name.toUpperCase().startsWith('GIT_')) env[name] = value;
  }
  return { ...env, GIT_CONFIG_GLOBAL: emptyConfig, GIT_CONFIG_NOSYSTEM: '1' };
}

export function createRepo(): TestRepo {
  const work = mkdtempSync(join(tmpdir(), 'cs-git-'));
  const emptyConfig = join(work, 'empty.gitconfig');
  writeFileSync(emptyConfig, '');
  const path = join(work, 'repo.git');
  const env = isolatedEnv(emptyConfig);

  const run = (args: string[], input?: string) => {
    const result = spawnSync('git', args, { encoding: 'utf8', env, input, windowsHide: true });
    if (result.error !== undefined) throw result.error;
    if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
    return result.stdout.trim();
  };
  const git = (...args: string[]) => run(['--git-dir', path, ...args]);

  run(['init', '--quiet', '--bare', '--initial-branch=main', path]);

  let time = 1767225600;
  const data = (text: string) => `data ${Buffer.byteLength(text)}\n${text}\n`;

  const change = ([file, entry]: [string, TestEntry]) => {
    if (typeof entry === 'string') return `M 100644 inline ${file}\n${data(entry)}`;
    if ('symlink' in entry) return `M 120000 inline ${file}\n${data(entry.symlink)}`;
    return `M 160000 ${entry.submodule} ${file}\n`;
  };

  return {
    path,
    work,
    git,
    commit(branch, files, from) {
      time += 60;
      // A new `fast-import` process starts a root commit unless it is told the parent.
      const exists = git('for-each-ref', `refs/heads/${branch}`) !== '';
      const parent = from ?? (exists ? `refs/heads/${branch}^0` : undefined);
      const stream = [
        `commit refs/heads/${branch}\n`,
        `committer T <t@changescope.invalid> ${time} +0000\n`,
        data(`${branch}\n`),
        parent === undefined ? '' : `from ${parent}\n`,
        ...Object.entries(files).map(change),
      ].join('');
      run(['--git-dir', path, 'fast-import', '--quiet'], stream);
      return git('rev-parse', `refs/heads/${branch}`);
    },
    remove() {
      rmSync(work, { recursive: true, force: true });
      // On Windows `rmSync` can delete nothing and report no error.
      if (existsSync(work)) throw new Error(`Not removed: ${work}`);
    },
  };
}

import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeFolder } from '../../src/git/diff.ts';

// Test repositories, written with `git fast-import`: nothing is checked out and no hook runs.

/**
 * The text or bytes of a plain file, an executable file, the target of a symlink, the commit of a
 * submodule, or `null` to delete the path.
 */
export type TestEntry =
  string | Uint8Array | { executable: string } | { symlink: string } | { submodule: string } | null;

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

  const run = (args: string[], input?: string | Buffer) => {
    const result = spawnSync('git', args, { encoding: 'utf8', env, input, windowsHide: true });
    if (result.error !== undefined) throw result.error;
    if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
    return result.stdout.trim();
  };
  const git = (...args: string[]) => run(['--git-dir', path, ...args]);

  run(['init', '--quiet', '--bare', '--initial-branch=main', path]);

  let time = 1767225600;
  const data = (content: string | Uint8Array) => {
    const bytes = Buffer.from(content);
    return Buffer.concat([Buffer.from(`data ${bytes.length}\n`), bytes, Buffer.from('\n')]);
  };
  const line = (head: string, content: string | Uint8Array) =>
    Buffer.concat([Buffer.from(head), data(content)]);

  const change = ([file, entry]: [string, TestEntry]) => {
    if (entry === null) return Buffer.from(`D ${file}\n`);
    if (typeof entry === 'string' || entry instanceof Uint8Array) {
      return line(`M 100644 inline ${file}\n`, entry);
    }
    if ('executable' in entry) return line(`M 100755 inline ${file}\n`, entry.executable);
    if ('symlink' in entry) return line(`M 120000 inline ${file}\n`, entry.symlink);
    return Buffer.from(`M 160000 ${entry.submodule} ${file}\n`);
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
      const stream = Buffer.concat([
        Buffer.from(`commit refs/heads/${branch}\n`),
        line(`committer T <t@changescope.invalid> ${time} +0000\n`, `${branch}\n`),
        Buffer.from(parent === undefined ? '' : `from ${parent}\n`),
        ...Object.entries(files).map(change),
      ]);
      // Git for Windows refuses a path with a quote unless this protection is off.
      run(['--git-dir', path, '-c', 'core.protectNTFS=false', 'fast-import', '--quiet'], stream);
      return git('rev-parse', `refs/heads/${branch}`);
    },
    remove() {
      removeFolder(work);
    },
  };
}

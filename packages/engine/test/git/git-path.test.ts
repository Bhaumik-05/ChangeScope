import { chmodSync, copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { delimiter, join, relative } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { readDiff, readSnapshot, resolveCommit } from '../../src/index.ts';
import { createRepo, type TestRepo } from '../helpers/git-repo.ts';

// F02 NFR-01: Git is never started from the current directory or the analyzed repository.

const windows = process.platform === 'win32';

/** A program named as Git that only fails, so a run of it shows in the result. */
function plantGit(folder: string): void {
  mkdirSync(folder, { recursive: true });
  if (windows) {
    const whoami = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'whoami.exe');
    copyFileSync(whoami, join(folder, 'git.exe'));
    return;
  }
  writeFileSync(join(folder, 'git'), '#!/bin/sh\nexit 1\n');
  chmodSync(join(folder, 'git'), 0o755);
}

describe('where Git is started from', { timeout: 60_000 }, () => {
  let repo: TestRepo;
  let sha: string;
  const start = process.cwd();
  const realPath = process.env.PATH ?? '';

  beforeAll(() => {
    repo = createRepo();
    sha = repo.commit('main', { 'a.js': '' });
    plantGit(repo.path);
    plantGit(join(repo.path, 'bin'));
  });
  afterEach(() => {
    process.chdir(start);
    vi.unstubAllEnvs();
  });
  afterAll(() => repo.remove());

  /** Runs in `folder` with `entries` before the real `PATH`, as a user's shell would. */
  function arrange(folder: string, ...entries: string[]) {
    // Without this variable, Windows looks for a bare program name in the current directory first.
    vi.stubEnv('NoDefaultCurrentDirectoryInExePath', undefined);
    vi.stubEnv('PATH', [...entries, realPath].join(delimiter));
    process.chdir(folder);
  }

  it('is not the current directory, also when `PATH` names it in a relative way', async () => {
    arrange(repo.path, '.', '', 'bin');

    expect(resolveCommit('.', 'HEAD')).toBe(sha);
    expect((await readSnapshot('.', sha)).files).toHaveLength(1);
  });

  it('is not the current directory when `PATH` names it in full', () => {
    const elsewhere = join(repo.work, 'elsewhere');
    plantGit(elsewhere);
    arrange(elsewhere, elsewhere);

    expect(resolveCommit(repo.path, 'HEAD')).toBe(sha);
  });

  it('is not a folder of the analyzed repository', async () => {
    arrange(repo.work, repo.path, join(repo.path, 'bin'));

    expect(resolveCommit(repo.path, 'HEAD')).toBe(sha);
    expect((await readSnapshot(repo.path, sha)).files).toHaveLength(1);
  });

  it('is not a folder of the repository when the path given is a subfolder of it', async () => {
    const tree = join(repo.work, 'tree');
    repo.git('clone', '--quiet', repo.path, tree);
    const inner = join(tree, 'server');
    mkdirSync(inner);
    plantGit(join(tree, 'bin'));
    arrange(repo.work, join(tree, 'bin'), tree);

    expect(resolveCommit(inner, 'HEAD')).toBe(sha);
    expect((await readSnapshot(inner, sha)).files).toHaveLength(1);
    expect((await readDiff(inner, sha, sha)).files).toEqual([]);
  });

  // The diff runs from a temporary repository, which is not the one being analyzed.
  it('is not a folder of the analyzed repository while differences are read', async () => {
    arrange(repo.work, repo.path, join(repo.path, 'bin'));

    expect((await readDiff(repo.path, sha, sha)).files).toEqual([]);
  });

  it('is GIT_NOT_FOUND when only such folders hold it', async () => {
    arrange(repo.work);
    vi.stubEnv('PATH', ['.', relative(repo.work, repo.path), repo.path].join(delimiter));

    expect(() => resolveCommit(repo.path, 'HEAD')).toThrow(
      expect.objectContaining({ code: 'GIT_NOT_FOUND' }),
    );
    await expect(readSnapshot(repo.path, sha)).rejects.toMatchObject({ code: 'GIT_NOT_FOUND' });
  });
});

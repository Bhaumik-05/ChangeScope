import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ChangeScopeError } from '@cs/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { resolveCommit, resolveRevisions } from '../../src/index.ts';
import { createRepo, type TestRepo } from '../helpers/git-repo.ts';

// F02 AC1, AC2 and AC19.
//
//   first ── second            main
//     └───── feature           feature (diverged from main)
//   orphan                     orphan  (no shared history)

let repo: TestRepo;
let first: string;
let second: string;
let feature: string;
let orphan: string;

beforeAll(() => {
  repo = createRepo();
  first = repo.commit('main', { 'a.txt': 'one\n' });
  second = repo.commit('main', { 'a.txt': 'two\n' });
  feature = repo.commit('feature', { 'b.txt': 'b\n' }, first);
  orphan = repo.commit('orphan', { 'c.txt': 'c\n' });
  repo.git('tag', 'light', first);
  repo.git(
    '-c',
    'user.name=T',
    '-c',
    'user.email=t@x.invalid',
    'tag',
    '-a',
    'full',
    '-m',
    'x',
    first,
  );
});

afterAll(() => repo.remove());

function errorOf(run: () => unknown): ChangeScopeError {
  try {
    run();
  } catch (error) {
    if (error instanceof ChangeScopeError) return error;
    throw error;
  }
  throw new Error('Nothing was thrown.');
}

describe('resolveCommit (AC1)', { timeout: 60_000 }, () => {
  it('resolves a branch, both kinds of tag, a full and a short SHA, and HEAD', () => {
    expect(resolveCommit(repo.path, 'feature')).toBe(feature);
    expect(resolveCommit(repo.path, 'light')).toBe(first);
    expect(resolveCommit(repo.path, 'full')).toBe(first);
    expect(resolveCommit(repo.path, second)).toBe(second);
    expect(resolveCommit(repo.path, second.slice(0, 8))).toBe(second);
    expect(resolveCommit(repo.path, 'HEAD')).toBe(second);
  });

  it('rejects anything that does not name a commit', () => {
    const blob = repo.git('rev-parse', 'main:a.txt');
    // A full path, so a shell would write it here from whatever folder it ran in.
    const marker = join(repo.work, 'marker');
    // `#` comments out what `resolveCommit` adds after the ref.
    const touch = `x; touch '${marker.replaceAll('\\', '/')}' #`;
    for (const ref of ['no-such-ref', blob, 'main^{tree}', '', '--output=x', touch]) {
      expect(errorOf(() => resolveCommit(repo.path, ref)).code, ref).toBe('INVALID_REVISION');
    }
    expect(existsSync(marker)).toBe(false);
  });

  // No program can be given such a name, so Git never sees it.
  it('rejects a ref with a NUL byte, or one too long to pass to Git', () => {
    for (const ref of ['ma\0in', 'x'.repeat(40_000), 'x'.repeat(200_000)]) {
      expect(errorOf(() => resolveCommit(repo.path, ref)).code).toBe('INVALID_REVISION');
      expect(errorOf(() => resolveRevisions(repo.path, 'main', ref)).code).toBe('INVALID_REVISION');
    }
  });

  it('rejects a folder that is not a repository', () => {
    const plain = join(repo.work, 'plain');
    mkdirSync(plain);

    expect(errorOf(() => resolveCommit(plain, 'HEAD')).code).toBe('NOT_A_REPOSITORY');
  });
});

describe('resolveRevisions (AC2)', { timeout: 60_000 }, () => {
  it('keeps a base that is an ancestor of the head', () => {
    expect(resolveRevisions(repo.path, 'light', 'main')).toEqual({
      requestedBaseSha: first,
      effectiveBaseSha: first,
      headSha: second,
    });
  });

  it('takes the merge base of two branches that diverged', () => {
    expect(resolveRevisions(repo.path, 'main', 'feature')).toEqual({
      requestedBaseSha: second,
      effectiveBaseSha: first,
      headSha: feature,
    });
  });

  it('rejects two histories with no common commit', () => {
    const error = errorOf(() => resolveRevisions(repo.path, 'main', 'orphan'));

    expect(error.code).toBe('NO_MERGE_BASE');
    expect(error.message).not.toContain('shallow');
    expect(orphan).not.toBe(first);
  });

  it('rejects a base or a head that names no commit', () => {
    for (const [base, head] of [
      ['nope', 'main'],
      ['main', '-x'],
    ] as const) {
      expect(errorOf(() => resolveRevisions(repo.path, base, head)).code).toBe('INVALID_REVISION');
    }
  });
});

describe('a shallow clone (AC19)', { timeout: 60_000 }, () => {
  it('says that the repository is shallow when the history lacks the merge base', () => {
    const shallow = join(repo.work, 'shallow.git');
    const url = pathToFileURL(repo.path).href;
    repo.git('clone', '--quiet', '--bare', '--depth=1', '--no-single-branch', url, shallow);

    const error = errorOf(() => resolveRevisions(shallow, 'main', 'feature'));

    expect(error.code).toBe('NO_MERGE_BASE');
    expect(error.message).toContain('shallow');
  });
});

describe('the empty hooks folder', { timeout: 60_000 }, () => {
  it('is gone when the call returns, also under a path with a non-ASCII character', () => {
    const temp = join(repo.work, 'tempé');
    mkdirSync(temp);
    for (const name of ['TMPDIR', 'TMP', 'TEMP']) vi.stubEnv(name, temp);
    try {
      resolveRevisions(repo.path, 'main', 'feature');

      expect(readdirSync(temp)).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

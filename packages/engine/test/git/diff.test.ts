import { mkdirSync, mkdtempSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildFixtureRepo } from '@cs/fixtures-tools';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { parseDiff, patchReader } from '../../src/git/diff.ts';
import { type ChangedFile, readDiff, resolveRevisions } from '../../src/index.ts';
import { createRepo, type TestRepo } from '../helpers/git-repo.ts';

// F02 AC3, AC14 and AC15. Every expected value is worked out by hand.

const repos: TestRepo[] = [];
const newRepo = () => {
  const repo = createRepo();
  repos.push(repo);
  return repo;
};
afterAll(() => {
  for (const repo of repos) repo.remove();
});

type Hunk = [oldStart: number, oldCount: number, newStart: number, newCount: number];

/** A changed file, with its line counts taken from the hunks. */
function changed(
  path: string,
  status: ChangedFile['status'],
  fileType: string,
  hunks: Hunk[] = [],
  oldPath?: string,
): ChangedFile {
  return {
    path,
    ...(oldPath !== undefined && { oldPath }),
    status,
    fileType,
    binary: false,
    linesAdded: hunks.reduce((sum, hunk) => sum + hunk[3], 0),
    linesDeleted: hunks.reduce((sum, hunk) => sum + hunk[1], 0),
    hunks: hunks.map(([oldStart, oldCount, newStart, newCount]) => ({
      oldStart,
      oldCount,
      newStart,
      newCount,
    })),
  };
}

const numbered = (name: string, count: number) =>
  Array.from({ length: count }, (_, index) => `${name} ${index + 1}\n`).join('');

describe('every kind of change (AC14)', { timeout: 60_000 }, () => {
  let repo: TestRepo;
  let base: string;
  let head: string;

  beforeAll(() => {
    repo = newRepo();
    const edited = numbered('edited', 10);
    base = repo.commit('main', {
      'mod.ts': 'a\nb\nc\n',
      'del.ts': 'x\ny\n',
      'move/same.ts': numbered('same', 4),
      'edited.ts': edited,
      'ext.js': numbered('extension', 4),
      'low.ts': 'keep\nold-one\nold-two\nold-three\n',
      'img.png': new Uint8Array([137, 80, 0, 1]),
      'run.ts': numbered('run', 3),
      link: { symlink: 'mod.ts' },
      sub: { submodule: '1'.repeat(40) },
      'kind.ts': 'kind\n',
      'dir é/a "q" file.ts': 'one\n',
      'ünï/old name.ts': numbered('unicode', 4),
    });
    head = repo.commit('main', {
      'mod.ts': 'a\nB\nc\nd\n',
      'del.ts': null,
      'add.ts': 'n1\nn2\nn3\n',
      'move/same.ts': null,
      'moved/same.ts': numbered('same', 4),
      'edited.ts': null,
      'edited-new.ts': edited.replace('edited 5\n', 'changed\n'),
      'ext.js': null,
      'ext.ts': numbered('extension', 4),
      'low.ts': null,
      'low2.ts': 'keep\nnew-one\nnew-two\nnew-three\n',
      'img.png': new Uint8Array([137, 80, 0, 2]),
      'run.ts': { executable: numbered('run', 3) },
      link: { symlink: 'del.ts' },
      sub: { submodule: '2'.repeat(40) },
      'kind.ts': { symlink: 'mod.ts' },
      'dir é/a "q" file.ts': 'two\n',
      'ünï/old name.ts': null,
      'ünï/new name.ts': numbered('unicode', 4),
    });
  });

  it('gives status, old path, type, counts and hunks, sorted by path', async () => {
    const diff = await readDiff(repo.path, base, head);

    expect(diff.files).toEqual([
      changed('add.ts', 'added', 'ts', [[0, 0, 1, 3]]),
      changed('del.ts', 'deleted', 'ts', [[1, 2, 0, 0]]),
      changed('dir é/a "q" file.ts', 'modified', 'ts', [[1, 1, 1, 1]]),
      changed('edited-new.ts', 'renamed', 'ts', [[5, 1, 5, 1]], 'edited.ts'),
      changed('ext.ts', 'renamed', 'ts', [], 'ext.js'),
      { ...changed('img.png', 'modified', 'png'), binary: true },
      // A file that became a symlink.
      changed('kind.ts', 'modified', 'ts'),
      changed('link', 'modified', 'none'),
      // Below 50% similarity.
      changed('low.ts', 'deleted', 'ts', [[1, 4, 0, 0]]),
      changed('low2.ts', 'added', 'ts', [[0, 0, 1, 4]]),
      changed('mod.ts', 'modified', 'ts', [
        [2, 1, 2, 1],
        [3, 0, 4, 1],
      ]),
      changed('moved/same.ts', 'renamed', 'ts', [], 'move/same.ts'),
      // Only the mode changed.
      changed('run.ts', 'modified', 'ts'),
      changed('sub', 'modified', 'none'),
      changed('ünï/new name.ts', 'renamed', 'ts', [], 'ünï/old name.ts'),
    ]);
    expect(diff.limitations).toEqual([]);
  });

  it('is empty when the base is the head', async () => {
    expect(await readDiff(repo.path, head, head)).toEqual({ files: [], limitations: [] });
  });

  it('refuses a revision that is not a commit', async () => {
    await expect(readDiff(repo.path, 'nothing', head)).rejects.toMatchObject({
      code: 'INVALID_REVISION',
    });
  });
});

it('gives the one change of `mern-orders` (AC14)', { timeout: 60_000 }, async () => {
  const fixture = buildFixtureRepo(
    fileURLToPath(new URL('../../../../fixtures/mern-orders', import.meta.url)),
  );
  try {
    expect(await readDiff(fixture.path, fixture.baseSha, fixture.headSha)).toEqual({
      files: [changed('server/src/models/order.ts', 'modified', 'ts', [[10, 0, 11, 1]])],
      limitations: [],
    });
  } finally {
    fixture.remove();
  }
});

// Lines of one length, so the share of the lines that stay is the similarity.
it('takes 60% similarity for a rename and 40% for a new file (AC14)', {
  timeout: 60_000,
}, async () => {
  const repo = newRepo();
  const text = (name: string, kept: number) =>
    Array.from(
      { length: 10 },
      (_, i) => `${i < kept ? name : name.toUpperCase()} line ${i}\n`,
    ).join('');
  const base = repo.commit('main', {
    'sixty.ts': text('sixsix', 10),
    'forty.ts': text('fourfo', 10),
  });
  const head = repo.commit('main', {
    'sixty.ts': null,
    'forty.ts': null,
    'sixty-new.ts': text('sixsix', 6),
    'forty-new.ts': text('fourfo', 4),
  });

  const { files } = await readDiff(repo.path, base, head);

  expect(files.map((file) => [file.path, file.status, file.oldPath])).toEqual([
    ['forty-new.ts', 'added', undefined],
    ['forty.ts', 'deleted', undefined],
    ['sixty-new.ts', 'renamed', 'sixty.ts'],
  ]);
});

it('leaves out what changed only on the base branch (AC3)', { timeout: 60_000 }, async () => {
  const repo = newRepo();
  const fork = repo.commit('main', { 'shared.ts': 'shared\n' });
  repo.commit('feature', { 'head.ts': 'head\n' }, fork);
  repo.commit('main', { 'base-only.ts': 'base\n', 'shared.ts': 'changed on main\n' });

  const { effectiveBaseSha, headSha } = resolveRevisions(repo.path, 'main', 'feature');
  const diff = await readDiff(repo.path, effectiveBaseSha, headSha);

  expect(diff.files).toEqual([changed('head.ts', 'added', 'ts', [[0, 0, 1, 1]])]);
});

it('says which manifests and compiler settings changed (AC15)', { timeout: 60_000 }, async () => {
  const repo = newRepo();
  const manifest = (name: string) => `{\n  "name": "${name}",\n  "private": true\n}\n`;
  const base = repo.commit('main', {
    'package.json': manifest('root'),
    'tsconfig.app.json': '{}\n',
    'jsconfig.json': '{}\n',
    'gone/tsconfig.json': '{ "compilerOptions": {} }\n',
    'old/package.json': manifest('moved'),
    'away/package.json': manifest('renamed-away'),
    'src/a.ts': 'a\n',
    'node_modules/x/package.json': manifest('x'),
    'base.json': '{}\n',
  });
  const head = repo.commit('main', {
    'package.json': manifest('root-2'),
    'tsconfig.app.json': '{ "strict": true }\n',
    'jsconfig.json': '{ "checkJs": true }\n',
    'gone/tsconfig.json': null,
    'old/package.json': null,
    'new/package.json': manifest('moved'),
    // A manifest that is renamed to another name is still a change of the manifests.
    'away/package.json': null,
    'away/package.bak': manifest('renamed-away'),
    'src/a.ts': 'b\n',
    'node_modules/x/package.json': manifest('y'),
    'base.json': '{ "strict": true }\n',
  });

  const { limitations } = await readDiff(repo.path, base, head);

  expect(limitations.map(({ code, path }) => [code, path])).toEqual(
    [
      'away/package.bak',
      'gone/tsconfig.json',
      'jsconfig.json',
      'new/package.json',
      'package.json',
      'tsconfig.app.json',
    ].map((path) => ['CONFIG_CHANGED', path]),
  );
});

describe('patch sections against raw entries', () => {
  const raw = Buffer.from(`:100644 100644 ${'1'.repeat(40)} ${'2'.repeat(40)} M\0a.ts\0`);
  const section = 'diff --git a/a.ts b/a.ts\n@@ -1 +1 @@\n-a\n+b\n';

  it.each([
    ['fewer', ''],
    ['more', section + section],
  ])('stops when there are %s', (_name, patch) => {
    const read = patchReader();
    read.push(Buffer.from(patch));
    expect(() => parseDiff(raw, read)).toThrow(expect.objectContaining({ code: 'GIT_FAILED' }));
  });
});

it('reads a patch that comes in pieces of any size', () => {
  const raw = Buffer.from(`:100644 100644 ${'1'.repeat(40)} ${'2'.repeat(40)} M\0a.ts\0`);
  const long = 'x'.repeat(500);
  const patch = Buffer.from(`diff --git a/a.ts b/a.ts\n@@ -1 +1,2 @@ ${long}\n-${long}\n+b\n+c\n`);

  for (const size of [1, 7, 101, patch.length]) {
    const read = patchReader();
    for (let at = 0; at < patch.length; at += size) read.push(patch.subarray(at, at + size));

    expect(parseDiff(raw, read)[0]?.file.hunks).toEqual([
      { oldStart: 1, oldCount: 1, newStart: 1, newCount: 2 },
    ]);
  }
});

describe('the temporary repository', { timeout: 60_000 }, () => {
  let temporary: string;

  beforeAll(() => {
    temporary = join(mkdtempSync(join(tmpdir(), 'cs-diff-')), 'é');
    mkdirSync(temporary);
  });
  afterAll(() => {
    vi.unstubAllEnvs();
    rmdirSync(temporary);
    rmdirSync(join(temporary, '..'));
  });

  it('is removed, after a result and after an error, under a path with `é`', async () => {
    // `tmpdir()` reads `TEMP` on Windows and `TMPDIR` elsewhere.
    for (const name of ['TMPDIR', 'TEMP', 'TMP']) vi.stubEnv(name, temporary);
    const repo = createRepo();
    try {
      const base = repo.commit('main', { 'a.ts': 'a\n' });
      const head = repo.commit('main', { 'a.ts': 'b\n' });
      const only = [basename(repo.work)];

      expect((await readDiff(repo.path, base, head)).files).toHaveLength(1);
      expect(readdirSync(temporary)).toEqual(only);

      // Without the old blob, Git cannot write the patch.
      const blob = repo.git('rev-parse', `${base}:a.ts`);
      unlinkSync(join(repo.path, 'objects', blob.slice(0, 2), blob.slice(2)));
      await expect(readDiff(repo.path, base, head)).rejects.toMatchObject({ code: 'GIT_FAILED' });
      expect(readdirSync(temporary)).toEqual(only);
    } finally {
      repo.remove();
      vi.unstubAllEnvs();
    }
  });
});

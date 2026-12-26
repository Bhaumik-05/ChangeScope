import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readSnapshot, type SnapshotResult } from '../../src/index.ts';
import { createRepo, type TestEntry, type TestRepo } from '../helpers/git-repo.ts';

// F02 AC8 and AC9. Every expected value is worked out by hand from the SRS limits and the spec.

const megabyte = 1_048_576;
const submodule = { submodule: '1'.repeat(40) };

/** Each path with its entry and the reason it is skipped, if it is. */
const cases: [string, TestEntry, string?][] = [
  ['node_modules/a.js', 'x', 'node-modules'],
  ['src/deep/node_modules/b.js', 'x', 'node-modules'],
  ['node_modules/x/a.min.js', 'x', 'node-modules'],
  ['node_modules/x/package.json', '{}', 'node-modules'],
  // At the root.
  ['dist/a.js', 'x', 'build-output'],
  ['build/sub/a.js', 'x', 'build-output'],
  ['out/a.js', 'x', 'build-output'],
  ['coverage/a.json', '{}', 'build-output'],
  ['.next/a.js', 'x', 'build-output'],
  // Beside a manifest.
  ['app/package.json', '{}'],
  ['app/dist/a.js', 'x', 'build-output'],
  ['app/build/a.js', 'x', 'build-output'],
  ['app/out/a.js', 'x', 'build-output'],
  ['app/coverage/a.js', 'x', 'build-output'],
  ['app/.next/a.js', 'x', 'build-output'],
  // Deeper, with no manifest beside the folder.
  ['app/src/dist/a.js', 'x'],
  ['src/build/a.js', 'x'],
  ['src/out/a.js', 'x'],
  ['src/coverage/a.js', 'x'],
  ['src/.next/a.js', 'x'],
  // A file, not a folder, with such a name.
  ['lib/dist', 'x'],
  ['a.min.js', 'x', 'minified'],
  ['a.min.css', 'x', 'minified'],
  ['B.MIN.JS', 'x'],
  ['link.js', { symlink: 'a.min.js' }, 'symlink'],
  ['dist/link', { symlink: 'a.js' }, 'symlink'],
  ['vendor', submodule, 'submodule'],
  ['dist/vendor', submodule, 'submodule'],
  ['big/exact.js', 'x'.repeat(megabyte)],
  ['big/over.js', 'x'.repeat(megabyte + 1), 'oversized'],
  // A skipped manifest makes no package.
  ['huge/package.json', `{}${' '.repeat(megabyte)}`, 'oversized'],
  ['huge/a.js', 'x'],
  ['image.png', 'x'.repeat(5 * megabyte)],
];

const reasons = (snapshot: SnapshotResult) =>
  Object.fromEntries(snapshot.files.map((file) => [file.path, file.skipReason]));

describe('skipped files (AC8)', { timeout: 60_000 }, () => {
  let repo: TestRepo;
  let snapshot: SnapshotResult;

  beforeAll(async () => {
    repo = createRepo();
    const sha = repo.commit(
      'main',
      Object.fromEntries(cases.map(([path, entry]) => [path, entry])),
    );
    snapshot = await readSnapshot(repo.path, sha);
  });

  afterAll(() => repo.remove());

  it('keeps every file, with the first reason that applies', () => {
    expect(reasons(snapshot)).toEqual(
      Object.fromEntries(cases.map(([path, , reason]) => [path, reason])),
    );
  });

  it('does not parse a skipped file, and leaves it without a role', () => {
    expect(snapshot.parsable.map((file) => file.path)).toEqual([
      'B.MIN.JS',
      'app/src/dist/a.js',
      'big/exact.js',
      'huge/a.js',
      'src/.next/a.js',
      'src/build/a.js',
      'src/coverage/a.js',
      'src/out/a.js',
    ]);
    expect(snapshot.parsable[2]?.text).toHaveLength(megabyte);
    for (const file of snapshot.files.filter((found) => found.skipReason !== undefined)) {
      expect(file, file.path).toMatchObject({ role: 'unclassified', roleEvidence: [] });
    }
  });

  it('does not make a package of a skipped manifest', () => {
    expect(snapshot.packages.map((found) => found.folder)).toEqual(['app']);
    expect(snapshot.files.find((file) => file.path === 'huge/a.js')?.package).toBe('.');
  });

  it('reports a limitation for an oversized file only', () => {
    expect(snapshot.limitations.map((found) => [found.code, found.path])).toEqual([
      ['FILE_TOO_LARGE', 'big/over.js'],
      ['FILE_TOO_LARGE', 'huge/package.json'],
    ]);
  });
});

describe('the limits (AC9)', { timeout: 60_000 }, () => {
  // `a.b/x.ts` comes before `a/x.ts` by code unit, which is not Git's order.
  const tree: [string, string][] = [
    ['0.json', '{}'],
    ['0/node_modules/i.js', ''],
    ['1.md', ''],
    ['2.json', '{}'],
    ['3.md', ''],
    ['a.b/x.ts', ''],
    ['a/x.ts', ''],
    ['b.js', ''],
    ['c.css', ''],
    ['d.html', ''],
  ];
  const repos: TestRepo[] = [];

  const snapshotOf = async (
    files: [string, string][],
    options: { maxFiles?: number; maxFileBytes?: number },
  ) => {
    const repo = createRepo();
    repos.push(repo);
    return readSnapshot(repo.path, repo.commit('main', Object.fromEntries(files)), options);
  };

  afterAll(() => {
    for (const repo of repos) repo.remove();
  });

  it('reads the first files in path order and counts no other file', async () => {
    const snapshot = await snapshotOf(tree, { maxFiles: 3 });

    expect(snapshot.parsable.map((file) => file.path)).toEqual(['a.b/x.ts', 'a/x.ts', 'b.js']);
    expect(snapshot.files.filter((file) => file.skipReason !== undefined)).toMatchObject([
      { path: '0/node_modules/i.js', skipReason: 'node-modules' },
      { path: 'c.css', skipReason: 'file-limit' },
      { path: 'd.html', skipReason: 'file-limit' },
    ]);
    expect(snapshot.limitations).toEqual([
      {
        code: 'FILE_LIMIT_REACHED',
        message: 'The limit of 3 source files was reached. Skipped: 2, the first being c.css.',
      },
    ]);
    expect(await snapshotOf([...tree].reverse(), { maxFiles: 3 })).toEqual(snapshot);
  });

  it('reads 10,000 source files when no limit is given', async () => {
    const names = Array.from({ length: 10_001 }, (_, i) => `f${String(i).padStart(5, '0')}.js`);
    const snapshot = await snapshotOf(
      names.map((name): [string, string] => [name, '']),
      {},
    );

    expect(snapshot.parsable).toHaveLength(10_000);
    expect(snapshot.files.filter((file) => file.skipReason !== undefined)).toMatchObject([
      { path: 'f10000.js', skipReason: 'file-limit' },
    ]);
  });

  it('skips a file that is one byte over the size limit', async () => {
    const snapshot = await snapshotOf(
      [
        ['eleven.js', 'x'.repeat(11)],
        ['ten.js', 'x'.repeat(10)],
      ],
      { maxFileBytes: 10 },
    );

    expect(reasons(snapshot)).toEqual({ 'eleven.js': 'oversized', 'ten.js': undefined });
  });
});

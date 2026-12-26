import { spawnSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readDiff, readSnapshot } from '../../src/index.ts';
import { createRepo, type TestRepo } from '../helpers/git-repo.ts';

// F02 AC20. A name is given here as `latin1`, one character for one byte, so `\xfe` is that byte.

/** Path, in `latin1`, and text. One level of folders is enough. */
type Files = [string, string][];

let repo: TestRepo;
beforeAll(() => {
  repo = createRepo();
});
afterAll(() => repo.remove());

/** Git with bytes for input, which `fast-import` through the helper cannot take for names. */
function git(args: string[], input: Buffer): string {
  const run = spawnSync('git', ['--git-dir', repo.path, ...args], { input, windowsHide: true });
  if (run.status !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr}`);
  return run.stdout.toString().trim();
}

function tree(files: Files): string {
  const folders = new Map<string, Files>();
  const records: [string, string][] = [];
  for (const [path, text] of files) {
    const [first = '', rest] = path.split('/');
    if (rest !== undefined) folders.set(first, [...(folders.get(first) ?? []), [rest, text]]);
    else
      records.push([
        first,
        `100644 blob ${git(['hash-object', '-w', '--stdin'], Buffer.from(text))}`,
      ]);
  }
  for (const [name, inside] of folders) records.push([name, `040000 tree ${tree(inside)}`]);
  const input = records.map(([name, entry]) => Buffer.from(`${entry}\t${name}\0`, 'latin1'));
  return git(['mktree', '-z'], Buffer.concat(input));
}

const commit = (files: Files) =>
  repo.git(
    '-c',
    'user.name=T',
    '-c',
    'user.email=t@changescope.invalid',
    'commit-tree',
    tree(files),
    '-m',
    'x',
  );

/** A name as `latin1` bytes that are UTF-8. */
const utf8 = (name: string) => Buffer.from(name).toString('latin1');

describe('paths that are not UTF-8 (AC20)', { timeout: 60_000 }, () => {
  it('leaves them out of the snapshot and counts them', async () => {
    const sha = commit([
      ['a\xfe.js', "import 'express';\n"],
      ['a\xff.js', "import 'react';\n"],
      ['d\xfe/package.json', '{ "dependencies": { "react": "1" } }'],
      ['ok.js', ''],
    ]);

    const snapshot = await readSnapshot(repo.path, sha);

    expect(snapshot.files.map((file) => file.path)).toEqual(['ok.js']);
    expect(snapshot.parsable.map((file) => file.path)).toEqual(['ok.js']);
    expect(snapshot.packages).toEqual([]);
    expect(snapshot.configFiles).toEqual([]);
    expect(snapshot.limitations).toEqual([
      {
        code: 'PATH_NOT_UTF8',
        message: 'Files left out because their path is not valid UTF-8: 3.',
      },
    ]);
  });

  it('keeps a name that really holds U+FFFD', async () => {
    const snapshot = await readSnapshot(repo.path, commit([[utf8('b\uFFFD.js'), '']]));

    expect(snapshot.files.map((file) => file.path)).toEqual(['b\uFFFD.js']);
    expect(snapshot.limitations).toEqual([]);
  });

  it('gives the diff of the readable paths alone', async () => {
    const lines = (name: string) => `${name} 1\n${name} 2\n${name} 3\n${name} 4\n`;
    const base = commit([
      ['changed\xfe.js', 'one\n'],
      ['from\xfe.js', lines('in')],
      ['out.js', lines('out')],
      ['both\xfe.js', lines('both')],
      ['d\xfe/package.json', '{}\n'],
      ['plain.js', 'a\n'],
    ]);
    const head = commit([
      ['changed\xfe.js', 'two\n'],
      // Renamed with an edit, so the lines of the rename are not the lines of the file.
      ['in.js', `${lines('in')}more\n`],
      ['to\xfe.js', lines('out')],
      ['both\xff.js', lines('both')],
      ['d\xfe/package.json', '{ }\n'],
      ['plain.js', 'b\n'],
    ]);

    const diff = await readDiff(repo.path, base, head);

    const file = { fileType: 'js', binary: false };
    expect(diff.files).toEqual([
      {
        ...file,
        path: 'in.js',
        status: 'added',
        linesAdded: 5,
        linesDeleted: 0,
        hunks: [{ oldStart: 0, oldCount: 0, newStart: 1, newCount: 5 }],
      },
      {
        ...file,
        path: 'out.js',
        status: 'deleted',
        linesAdded: 0,
        linesDeleted: 4,
        hunks: [{ oldStart: 1, oldCount: 4, newStart: 0, newCount: 0 }],
      },
      {
        ...file,
        path: 'plain.js',
        status: 'modified',
        linesAdded: 1,
        linesDeleted: 1,
        hunks: [{ oldStart: 1, oldCount: 1, newStart: 1, newCount: 1 }],
      },
    ]);
    // `changed`, `from`, `out`, `both` and the manifest, which gives no `CONFIG_CHANGED`.
    expect(diff.limitations).toEqual([
      {
        code: 'PATH_NOT_UTF8',
        message: 'Changes left out or rewritten because a path is not valid UTF-8: 5.',
      },
    ]);
  });
});

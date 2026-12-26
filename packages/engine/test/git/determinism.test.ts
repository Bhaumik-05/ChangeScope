import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { readDiff, readSnapshot } from '../../src/index.ts';
import { createRepo, type TestEntry, type TestRepo } from '../helpers/git-repo.ts';

// F02 AC16: the same files give the same result, wherever and however the repository is read.

const repos: TestRepo[] = [];
const newRepo = () => {
  const repo = createRepo();
  repos.push(repo);
  return repo;
};
afterAll(() => {
  vi.unstubAllEnvs();
  for (const repo of repos) repo.remove();
});

const baseFiles: [string, TestEntry][] = [
  ['package.json', '{ "name": "root", "dependencies": { "express": "1" } }\n'],
  ['web/package.json', '{ "name": "web", "dependencies": { "react": "1" } }\n'],
  ['web/tsconfig.json', '{ "extends": "./base", "references": [{ "path": ".." }] }\n'],
  ['web/base.json', '{ "compilerOptions": {} }\n'],
  ['tsconfig.json', '{ "compilerOptions": {} }\n'],
  ['a.b/x.ts', "import express from 'express';\n"],
  ['a/x.ts', "import { model } from 'mongoose';\nmodel('A');\n"],
  ['web/é page.tsx', 'export const page = 1;\n'],
  ['web/old.css', '.a {}\n.b {}\n.c {}\n'],
  ['bad.js', new Uint8Array([99, 255, 10])],
  ['dist/out.js', 'out\n'],
  ['style.scss', '$a: 1;\n'],
];

const headFiles: [string, TestEntry][] = [
  ['a/x.ts', "import { model } from 'mongoose';\nmodel('B');\n"],
  ['web/old.css', null],
  ['web/new.css', '.a {}\n.b {}\n.c {}\n'],
  ['web/package.json', '{ "name": "web", "dependencies": { "react": "2" } }\n'],
  ['added.html', '<p></p>\n'],
];

/** A base and a head, with the files of each commit written in the order given. */
function build(order: (files: [string, TestEntry][]) => [string, TestEntry][]) {
  const repo = newRepo();
  const base = repo.commit('main', Object.fromEntries(order(baseFiles)));
  const head = repo.commit('main', Object.fromEntries(order(headFiles)));
  return { repo, base, head };
}

/** Both snapshots and the diff, as the JSON that is compared. */
async function readAll({ repo, base, head }: ReturnType<typeof build>) {
  return JSON.stringify([
    await readSnapshot(repo.path, base),
    await readSnapshot(repo.path, head),
    await readDiff(repo.path, base, head),
  ]);
}

/** What Git says when it is run in the repository with no protection. */
function plainPatch({ repo, base, head }: ReturnType<typeof build>) {
  const env: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (!name.toUpperCase().startsWith('GIT_')) env[name] = value;
  }
  env.GIT_CONFIG_NOSYSTEM = '1';
  const args = ['--git-dir', repo.path, 'diff-tree', '-r', '-p', base, head, '--', 'a/x.ts'];
  return spawnSync('git', args, { env, encoding: 'utf8', windowsHide: true }).stdout;
}

/** Points Git's user settings at `home`. */
function useHome(home: string) {
  vi.stubEnv('HOME', home);
  vi.stubEnv('USERPROFILE', home);
  vi.stubEnv('XDG_CONFIG_HOME', join(home, '.config'));
}

// Each case starts many Git processes, which are slow on Windows.
describe('determinism (AC16)', { timeout: 60_000 }, () => {
  it('is the same in two folders and with the files committed in another order', async () => {
    const one = build((files) => files);
    const two = build((files) => files);
    const reversed = build((files) => [...files].reverse());

    expect(two.repo.path).not.toBe(one.repo.path);
    expect([reversed.base, reversed.head]).toEqual([one.base, one.head]);
    const expected = await readAll(one);
    expect(await readAll(two)).toBe(expected);
    expect(await readAll(reversed)).toBe(expected);
  });

  it("is the same when a copy's `.git/info/attributes` calls the files binary", async () => {
    const clean = build((files) => files);
    const marked = build((files) => files);
    mkdirSync(join(marked.repo.path, 'info'), { recursive: true });
    writeFileSync(join(marked.repo.path, 'info', 'attributes'), '*.ts binary\n');

    expect(plainPatch(marked)).toContain('Binary files');
    expect(await readAll(marked)).toBe(await readAll(clean));
  });

  it("is the same with a user's attributes and settings that call the files binary", async () => {
    const built = build((files) => files);
    const cleanHome = join(built.repo.work, 'clean-home');
    const attributesHome = join(built.repo.work, 'attributes-home');
    const settingsHome = join(built.repo.work, 'settings-home');
    for (const home of [cleanHome, attributesHome, settingsHome]) {
      mkdirSync(join(home, '.config', 'git'), { recursive: true });
    }
    writeFileSync(join(attributesHome, '.config', 'git', 'attributes'), '*.ts binary\n');
    writeFileSync(join(settingsHome, '.gitconfig'), '[core]\n\tbigFileThreshold = 1\n');

    try {
      useHome(cleanHome);
      expect(plainPatch(built)).not.toContain('Binary files');
      const expected = await readAll(built);
      // Each setting by itself, so neither can hide that the other does nothing.
      for (const home of [attributesHome, settingsHome]) {
        useHome(home);
        expect(plainPatch(built)).toContain('Binary files');
        expect(await readAll(built)).toBe(expected);
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

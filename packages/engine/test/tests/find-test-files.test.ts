import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readSnapshot, type SnapshotResult } from '../../src/index.ts';
import { createRepo, type TestEntry, type TestRepo } from '../helpers/git-repo.ts';
import { reportFor } from './helpers.ts';

// F09 T2: test files by setup, import and default patterns (AC3, AC4). Every expected value is
// worked out by hand from "Finding test files".

const repos: TestRepo[] = [];

async function snapshotOf(files: Record<string, TestEntry>): Promise<SnapshotResult> {
  const repo = createRepo();
  repos.push(repo);
  return readSnapshot(repo.path, repo.commit('main', files), { maxFileBytes: 2_000 });
}

afterAll(() => {
  for (const repo of repos) repo.remove();
});

const lists = (...names: string[]) =>
  JSON.stringify({ devDependencies: Object.fromEntries(names.map((name) => [name, '1'])) });

/** `path framework package` of each test file, in the order of the result. */
const found = ({ testFiles }: SnapshotResult) =>
  testFiles.map((file) => `${file.path} ${file.framework} ${file.package}`);

const unsupported = ({ limitations }: SnapshotResult) =>
  limitations.filter(({ code }) => code === 'UNSUPPORTED_TEST_FRAMEWORK');

/** One limitation for the revision, with this number and without a path. */
const unsupportedFiles = (count: number) => [
  { code: 'UNSUPPORTED_TEST_FRAMEWORK', message: expect.stringMatching(`\\b${count}\\.$`) },
];

const empty = (folder: string, names: readonly string[]) =>
  Object.fromEntries(names.map((name) => [`${folder}/${name}`, 'export {};\n']));

describe('default patterns (AC3)', { timeout: 60_000 }, () => {
  const names = [
    'a.test.ts',
    'b.spec.jsx',
    'test.js',
    '__tests__/c.js',
    'test/d.js',
    'e.ts',
    'f.test.mjs',
    'h.test.helpers.ts',
    '__tests__/g.d.ts',
    // Near misses of a name and of a folder.
    'latest.js',
    'my-test.js',
    'i.test.css',
    'i.test.json',
    'j.test.d.ts',
    '__tests__x/k.js',
  ];
  let snapshot: SnapshotResult;

  beforeAll(async () => {
    snapshot = await snapshotOf({
      'j/package.json': lists('jest'),
      ...empty('j', names),
      'v/package.json': lists('vitest'),
      ...empty('v', names),
      'cra/package.json': lists('react-scripts'),
      ...empty('cra', ['src/a.test.js', 'src/deep/__tests__/b.js', 'scripts/a.test.js']),
      ...empty('cra', ['srcs/a.test.js', 'scripts/src/a.test.js']),
      'crajest/package.json': lists('react-scripts', 'jest'),
      ...empty('crajest', ['scripts/a.test.js']),
    });
  }, 60_000);

  it('finds the files of Jest, of Vitest and of react-scripts, sorted by path', () => {
    expect(found(snapshot)).toEqual([
      'cra/src/a.test.js jest cra',
      'cra/src/deep/__tests__/b.js jest cra',
      'crajest/scripts/a.test.js jest crajest',
      'j/__tests__/c.js jest j',
      'j/a.test.ts jest j',
      'j/b.spec.jsx jest j',
      'j/test.js jest j',
      'v/a.test.ts vitest v',
      'v/b.spec.jsx vitest v',
    ]);
  });

  it('does not count files that only the patterns leave out', () => {
    expect(unsupported(snapshot)).toEqual([]);
  });
});

describe('the framework of a file (AC4)', { timeout: 60_000 }, () => {
  const five = {
    'jest/package.json': lists('jest'),
    'jest/e2e.test.ts': "import { test } from '@playwright/test';\n",
    'jest/node.test.ts': "import test from 'node:test';\n",
    'jest/mocha.test.ts': "import { it } from 'mocha';\n",
    // Its nearest folder lists `mocha`, so the setup above it does not count.
    'jest/mocha/package.json': lists('mocha'),
    'jest/mocha/a.test.ts': '',
    'none/package.json': '{}',
    'none/a.test.ts': '',
  };

  it('leaves the tests of other frameworks out and counts them', async () => {
    const snapshot = await snapshotOf(five);

    expect(snapshot.testFiles).toEqual([]);
    expect(unsupported(snapshot)).toEqual(unsupportedFiles(5));
  });

  it('counts a Cypress name and an import, and no file of another type', async () => {
    const snapshot = await snapshotOf({
      ...five,
      'none/a.cy.ts': '',
      'none/login.ts': "import '@playwright/test';\n",
      'none/data.test.json': '{}',
      'none/b.test.mjs': '',
      'none/c.test.d.ts': '',
      // Only Jest would take these names.
      'none/test.js': '',
      'none/__tests__/d.js': '',
    });

    expect(snapshot.testFiles).toEqual([]);
    expect(unsupported(snapshot)).toEqual(unsupportedFiles(7));
  });

  it('takes the import before the setup, and the nearest setup or mocha after it', async () => {
    const snapshot = await snapshotOf({
      'package.json': lists('vitest'),
      'jest/package.json': lists('jest'),
      'jest/own.test.ts': "import { it } from 'vitest';\n",
      // Named as only Jest does: the patterns are those of the framework.
      'jest/test.ts': "import { it } from 'vitest';\n",
      'jest/deep/er/a.test.ts': '',
      'plain/package.json': lists('lodash'),
      'plain/a.test.ts': '',
      'plain/globals.test.ts': "import { it } from '@jest/globals';\n",
      'plain/required.test.js': "const { jest } = require('jest');\n",
      'plain/helper.ts': "import { it } from 'vitest';\n",
      'mixed/package.json': lists('mocha', 'jest'),
      'mixed/a.test.ts': '',
      'mixed/two.test.ts': "import 'mocha';\nimport 'vitest';\n",
    });

    expect(found(snapshot)).toEqual([
      'jest/deep/er/a.test.ts jest jest',
      'jest/own.test.ts vitest jest',
      'mixed/a.test.ts jest mixed',
      'mixed/two.test.ts vitest mixed',
      'plain/a.test.ts vitest plain',
      'plain/globals.test.ts jest plain',
      'plain/required.test.js jest plain',
    ]);
    expect(unsupported(snapshot)).toEqual([]);
  });

  it('takes the first framework whose patterns match when a folder has both', async () => {
    const snapshot = await snapshotOf({
      'both/package.json': lists('vitest', 'jest'),
      ...empty('both', ['a.test.ts', '__tests__/b.ts', 'c.ts']),
      // The patterns of react-scripts hold under `src` only.
      'cra/package.json': lists('vitest', 'react-scripts'),
      ...empty('cra', ['src/a.test.ts', 'scripts/a.test.ts', 'scripts/test.ts']),
    });

    expect(found(snapshot)).toEqual([
      'both/__tests__/b.ts jest both',
      'both/a.test.ts jest both',
      'cra/scripts/a.test.ts vitest cra',
      'cra/src/a.test.ts jest cra',
    ]);
    expect(unsupported(snapshot)).toEqual([]);
  });
});

it('knows a setup by the name of its file and by the key `jest`', { timeout: 60_000 }, async () => {
  const configs: Record<string, string> = {
    'a/jest.config.js': '',
    'b/jest.config.unit.cts': '',
    'c/jest.config.json': '{}',
    'd/vitest.config.mts': '',
    'e/vitest.config.unit.ts': '',
    'f/package.json': JSON.stringify({ jest: { verbose: true } }),
    'g/package.json': JSON.stringify({ peerDependencies: { jest: '1' } }),
    // Too large to be read, but there.
    'h/vitest.config.ts': `// ${'x'.repeat(2_000)}`,
    // None of these is a setup.
    'no1/jest.setup.js': '',
    'no2/vitest.config.json': '{}',
    'no3/my-jest.config.js': '',
    'no4/package.json': JSON.stringify({ name: 'jest', scripts: { jest: 'jest' } }),
    'no5/node_modules/jest.config.js': '',
    'no6/jest.config.js': '',
  };
  const folders = [...new Set(Object.keys(configs).map((path) => path.split('/')[0] ?? ''))];
  const snapshot = await snapshotOf({
    ...Object.fromEntries(folders.map((folder) => [`${folder}/x.test.ts`, ''])),
    ...configs,
    'no6/jest.config.js': { symlink: '../a/jest.config.js' },
  });

  expect(found(snapshot)).toEqual([
    'a/x.test.ts jest .',
    'b/x.test.ts jest .',
    'c/x.test.ts jest .',
    'd/x.test.ts vitest .',
    'e/x.test.ts vitest .',
    'f/x.test.ts jest f',
    'g/x.test.ts jest g',
    'h/x.test.ts vitest .',
  ]);
  expect(unsupported(snapshot)).toEqual(unsupportedFiles(6));
});

it('never takes a skipped file', { timeout: 60_000 }, async () => {
  const snapshot = await snapshotOf({
    'package.json': lists('jest'),
    'big.test.ts': `// ${'x'.repeat(2_000)}`,
    'node_modules/a/a.test.ts': '',
    'link.test.ts': { symlink: 'ok.test.ts' },
    'ok.test.ts': '',
  });

  expect(found(snapshot)).toEqual(['ok.test.ts jest .']);
  expect(unsupported(snapshot)).toEqual([]);
});

it('never recommends a test of another framework (AC4)', { timeout: 60_000 }, async () => {
  const uses = (start: string) => `${start}import { core } from './core.js';\ncore();\n`;
  const report = await reportFor(
    {
      'package.json': lists('jest'),
      'core.js': 'export function core() { return 1; }\n',
      'e2e.test.ts': uses("import { test } from '@playwright/test';\n"),
      'mocha.test.ts': uses("import { it } from 'mocha';\n"),
      'node.test.ts': uses("import test from 'node:test';\n"),
      'own.test.ts': uses(''),
    },
    { 'core.js': 'export function core() { return 2; }\n' },
  );

  expect(report.testMappings.map(({ testPath }) => testPath)).toEqual(['own.test.ts']);
  expect(report.testRecommendations.map(({ testPath }) => testPath)).toEqual(['own.test.ts']);
});

import { afterAll, describe, expect, it } from 'vitest';
import { readSnapshot } from '../../src/index.ts';
import { createRepo, type TestEntry, type TestRepo } from '../helpers/git-repo.ts';

// F09 T9: the patterns of a configuration choose the test files (AC5, AC6, AC7). Every expected
// path is worked out by hand from "Patterns" and "Reading a configuration".

const repos: TestRepo[] = [];
afterAll(() => {
  for (const repo of repos) repo.remove();
});

/** The test files by folder, and the paths of the configurations that could not be read fully. */
async function search(files: Record<string, TestEntry>, maxFileBytes = 2_000) {
  const repo = createRepo();
  repos.push(repo);
  const snapshot = await readSnapshot(repo.path, repo.commit('main', files), {
    maxFileBytes,
  });
  const notRead = snapshot.limitations.filter(({ code }) => code === 'TEST_CONFIG_NOT_READ');
  return {
    found: snapshot.testFiles.map(({ path }) => path),
    frameworks: new Set(snapshot.testFiles.map(({ framework }) => framework)),
    notRead: notRead.map(({ path }) => path),
  };
}

/** Each folder with its configuration and files. `+` in front of a file says that it is a test. */
async function check(
  folders: Record<string, { config: Record<string, string>; files: string[]; notRead?: string }>,
) {
  const all = Object.entries(folders).flatMap(([folder, { config, files }]) => [
    ...Object.entries(config).map(([name, text]) => [`${folder}/${name}`, text]),
    ...files.map((file) => [`${folder}/${file.replace(/^\+/, '')}`, 'export {};\n']),
  ]);
  const expected = Object.entries(folders).flatMap(([folder, { files }]) =>
    files.filter((file) => file.startsWith('+')).map((file) => `${folder}/${file.slice(1)}`),
  );
  const result = await search(Object.fromEntries(all));
  expect(result.found).toEqual(expected.sort());
  expect(result.notRead).toEqual(
    Object.entries(folders)
      .flatMap(([folder, { notRead }]) => (notRead ? [`${folder}/${notRead}`] : []))
      .sort(),
  );
}

const jest = (body: string) => ({ 'jest.config.js': `module.exports = { ${body} };\n` });
const vitest = (body: string, outside = '') => ({
  'vitest.config.ts': `export default defineConfig({ ${outside} test: { ${body} } });\n`,
});
const lists = (...names: string[]) =>
  JSON.stringify({ devDependencies: Object.fromEntries(names.map((name) => [name, '1'])) });

describe('the patterns of Jest (AC5)', { timeout: 60_000 }, () => {
  it('choose exactly the files that they name', async () => {
    await check({
      match: {
        config: jest("testMatch: ['**/test/**/*.test.(ts|js)']"),
        files: ['+test/a.test.ts', '+test/x/b.test.js', 'test/c.test.tsx', 'src/d.test.ts'],
      },
      regex: {
        config: jest("testRegex: '\\\\.it\\\\.js$'"),
        files: ['+a.it.js', 'a.test.js', '__tests__/b.js'],
      },
      ignore: {
        config: jest(
          "testPathIgnorePatterns: ['/__tests__/helpers/', '\\\\.helper\\\\.ts$', '<rootDir>/e2e/']",
        ),
        files: [
          ...['+__tests__/a.ts', '__tests__/helpers/host.ts', '__tests__/b.helper.ts'],
          ...['e2e/a.test.js', '+src/e2e/a.test.js', '+a.test.js', 'a.js'],
        ],
      },
      after: {
        config: jest("testMatch: ['**/*.js', '!**/b.js', '!**/*.config.js']"),
        files: ['+a.js', 'b.js', '+x/c.js', 'x/b.js'],
      },
      before: {
        config: jest("testMatch: ['!**/b.js', '**/{a,b}.js']"),
        files: ['+a.js', '+b.js', 'c.js'],
      },
      roots: {
        config: jest("roots: ['<rootDir>/src', 'unit']"),
        files: ['+src/a.test.js', '+unit/x/a.test.js', 'srcs/a.test.js', 'a.test.js'],
      },
      rootdir: {
        config: jest(
          "rootDir: 'app', roots: ['<rootDir>/../lib'], testMatch: ['<rootDir>/../lib/*']",
        ),
        files: ['+lib/a.js', 'app/a.js', 'lib/x/a.js', 'app/a.test.js'],
      },
      rootdironly: { config: jest("rootDir: './app'"), files: ['+app/a.test.js', 'a.test.js'] },
      key: {
        config: { 'package.json': JSON.stringify({ jest: { testRegex: ['\\.a\\.js$', 'b.js'] } }) },
        files: ['+x.a.js', '+b.js', 'c.test.js'],
      },
      json: {
        config: { 'jest.config.json': '{ "testMatch": ["**/*.a.js"] }' },
        files: ['+x.a.js', 'c.test.js'],
      },
      mjs: {
        config: { 'jest.config.mjs': "export default { testMatch: ['**/*.a.js'] };" },
        files: ['+x.a.js', 'c.test.js'],
      },
    });
  });
});

describe('the patterns of Vitest (AC5)', { timeout: 60_000 }, () => {
  it('choose exactly the files that they name', async () => {
    await check({
      include: {
        config: vitest("include: ['test/unit/**/*.test.{js,ts}']"),
        files: ['+test/unit/a.test.js', '+test/unit/x/b.test.ts', 'a.test.js', 'test/a.test.js'],
      },
      negated: {
        config: vitest("include: ['!b.js', '*.js']"),
        files: ['+a.js', 'b.js'],
      },
      exclude: {
        config: vitest("exclude: ['e2e', '**/*.slow.test.ts']"),
        files: ['+a.test.ts', 'a.slow.test.ts', 'e2e/x/a.test.ts', '+x/e2e/a.test.ts', 'test.ts'],
      },
      root: {
        config: vitest("include: ['*.js']", "root: './app',"),
        files: ['+app/a.js', 'a.js', 'app/x/a.js'],
      },
      dir: {
        config: vitest("dir: 'unit'", "root: 'app',"),
        files: ['+app/unit/a.test.js', 'app/a.test.js', 'unit/a.test.js'],
      },
      // Matching one of them is enough.
      two: {
        config: {
          ...vitest("include: ['unit/*.js']"),
          'vitest.config.e2e.mts': "export default { test: { include: ['e2e/*.js'] } };",
        },
        files: ['+unit/a.js', '+e2e/a.js', 'a.test.js'],
      },
      vite: {
        config: {
          'vite.config.ts': "export default defineConfig({ test: { include: ['a.js'] } });",
        },
        files: ['+a.js', 'a.test.js'],
      },
      beside: {
        config: {
          ...vitest("include: ['a.js']"),
          'vite.config.ts': "export default { ...base, test: { include: ['b.js'] } };",
        },
        files: ['+a.js', 'b.js', 'b.test.js'],
      },
      // No `test` object, so it sets nothing up.
      plain: {
        config: { 'vite.config.ts': "export default { root: 'x' };" },
        files: ['a.test.js'],
      },
    });
  });
});

it('reads patterns from the root of the repository', { timeout: 60_000 }, async () => {
  const jestRoot = await search({
    ...jest("testPathIgnorePatterns: ['<rootDir>/e2e/'], roots: ['<rootDir>'], rootDir: '.'"),
    'a.test.js': '',
    'e2e/a.test.js': '',
  });
  expect(jestRoot).toMatchObject({ found: ['a.test.js'], notRead: [] });

  const vitestRoot = await search({
    ...vitest("include: ['src/*.js', './b.js']"),
    'src/a.js': '',
    'b.js': '',
    'c.test.js': '',
  });
  expect(vitestRoot).toMatchObject({ found: ['b.js', 'src/a.js'], notRead: [] });
});

it('takes the nearest configuration of the framework', { timeout: 60_000 }, async () => {
  const { found, notRead } = await search({
    ...jest("testMatch: ['**/*.root.js']"),
    'a.root.js': '',
    'a.test.js': '',
    // A manifest alone is a setup without patterns of its own.
    'listed/package.json': lists('jest'),
    'listed/a.root.js': '',
    'listed/a.test.js': '',
    'own/jest.config.js': "module.exports = { testMatch: ['**/*.own.js'] };",
    'own/a.root.js': '',
    'own/a.own.js': '',
    // The configuration of the other framework says nothing about Jest.
    'other/vitest.config.ts': "export default { test: { include: ['**/*.vi.js'] } };",
    'other/a.vi.js': '',
    'other/a.root.js': '',
    'other/b.root.js': "import { it } from '@jest/globals';\n",
    // Of two frameworks, the first whose patterns match.
    'both/package.json': lists('jest', 'vitest'),
    'both/vitest.config.ts': "export default { test: { include: ['**/*.js'] } };",
    'both/a.root.js': '',
    'both/b.js': '',
  });

  expect(found).toEqual([
    ...['a.root.js', 'both/a.root.js', 'both/b.js', 'listed/a.root.js'],
    ...['other/a.vi.js', 'other/b.root.js', 'own/a.own.js'],
  ]);
  expect(notRead).toEqual([]);
});

describe('a configuration that is not read fully (AC6)', { timeout: 60_000 }, () => {
  const jestName = 'jest.config.js';
  const vitestName = 'vitest.config.ts';
  /** The defaults of Jest. */
  const defaults = ['+a.test.js', '+__tests__/b.js', 'a.it.js'];

  it('is reported once, and what can be read holds beside the defaults', async () => {
    await check({
      function: {
        config: { [jestName]: "module.exports = () => ({ testRegex: 'it' });" },
        files: defaults,
        notRead: jestName,
      },
      large: {
        config: { [jestName]: `module.exports = { testRegex: 'it' }; // ${'x'.repeat(2_000)}` },
        files: defaults,
        notRead: jestName,
      },
      // F02 gives files of this type no reason for their size.
      largemjs: {
        config: {
          'jest.config.mjs': `export default { testRegex: 'it' }; // ${'x'.repeat(2_000)}`,
        },
        files: defaults,
        notRead: 'jest.config.mjs',
      },
      invalid: { config: { [jestName]: '{{{' }, files: defaults, notRead: jestName },
      literal: {
        config: jest("testMatch: globs, testPathIgnorePatterns: ['/old/'], roots: dirs"),
        files: [...defaults, 'old/a.test.js'],
        notRead: jestName,
      },
      spread: {
        config: jest("...base, testRegex: 'it'"),
        files: ['+a.it.js', 'a.test.js'],
        notRead: jestName,
      },
      projects: {
        config: jest("projects: ['a'], testRegex: 'it'"),
        files: ['+a.it.js', 'a.test.js'],
        notRead: jestName,
      },
      preset: { config: jest("preset: 'x'"), files: defaults, notRead: jestName },
      key: {
        config: { 'package.json': JSON.stringify({ jest: { preset: 'x', testRegex: 'it' } }) },
        files: ['+a.it.js', 'a.test.js'],
        notRead: 'package.json',
      },
      rootdir: {
        config: jest("rootDir: '..', testRegex: 'it'"),
        files: ['+a.it.js', 'a.test.js'],
        notRead: jestName,
      },
      roots: {
        config: jest("roots: ['<rootDir>/src', '<rootDir>/../lib']"),
        files: defaults,
        notRead: jestName,
      },
      pattern: {
        config: jest("testMatch: ['**/*.js', '[b-a]']"),
        files: defaults,
        notRead: jestName,
      },
      ignore: {
        config: jest("testPathIgnorePatterns: ['(a', 'test']"),
        files: defaults,
        notRead: jestName,
      },
      // The one that can be read is the setting, not the default.
      regexonly: {
        config: jest("testMatch: globs, testRegex: 'it'"),
        files: ['+a.it.js', 'a.test.js'],
        notRead: jestName,
      },
      vroot: {
        config: vitest("include: ['a.js']", "root: '../x',"),
        files: ['+a.js', 'a.test.js'],
        notRead: vitestName,
      },
      vdir: {
        config: vitest("dir: '/x', include: ['a.js']"),
        files: ['+a.js', 'a.test.js'],
        notRead: vitestName,
      },
      vinclude: {
        config: vitest("include: ['../x/*.js', 'a.js'], exclude: ['b.test.js']"),
        files: ['+a.test.js', 'b.test.js', 'a.js'],
        notRead: vitestName,
      },
      vspread: {
        config: vitest("...shared, exclude: ['b.test.js']"),
        files: ['+a.test.js', 'b.test.js'],
        notRead: vitestName,
      },
      workspace: {
        config: { 'package.json': lists('vitest'), 'vitest.workspace.ts': "export default ['a'];" },
        files: ['+a.test.js'],
        notRead: 'vitest.workspace.ts',
      },
      vite: {
        config: { 'package.json': lists('vitest'), 'vite.config.ts': 'export default () => ({});' },
        files: ['+a.test.js'],
        notRead: 'vite.config.ts',
      },
      vitetest: {
        config: { 'vite.config.ts': "export default { test: { dir, include: ['a.js'] } };" },
        files: ['+a.js', 'a.test.js'],
        notRead: 'vite.config.ts',
      },
    });
  });

  it('is not reported when what is missing says nothing about tests', async () => {
    await check({
      tsjest: { config: jest("preset: 'ts-jest'"), files: defaults },
      // These folders do not list Vitest.
      vite: { config: { 'vite.config.ts': 'export default () => ({});' }, files: ['a.test.js'] },
      spread: { config: { 'vite.config.ts': 'export default { ...x };' }, files: ['a.test.js'] },
      modules: {
        config: { 'node_modules/x/jest.config.js': 'module.exports = f();' },
        files: ['a.test.js'],
      },
    });
  });

  it('gives a slow pattern the same result whether or not a path is slow (AC7)', async () => {
    const config = jest("testRegex: '(a+)+$'");
    await check({
      slow: { config, files: [`${'a'.repeat(40)}!.js`, '+a.test.js'], notRead: jestName },
      fast: { config, files: ['b.js', '+a.test.js'], notRead: jestName },
    });
  });
});

it('limits the patterns of all configurations of one folder together (AC7)', {
  timeout: 60_000,
}, async () => {
  const many = (name: string) =>
    `module.exports = { testRegex: '${name}\\\\.js$', testMatch: [${Array.from({ length: 400 }, (_, i) => `'**/*a*b*c*/${i}'`)}] };`;
  const { found, notRead } = await search(
    {
      'jest.config.a.js': many('first'),
      'jest.config.b.js': many('second'),
      'first.js': '',
      'second.js': '',
    },
    20_000,
  );

  // What is too much is refused, and the small pattern beside it still holds.
  expect(notRead).toEqual(['jest.config.a.js', 'jest.config.b.js']);
  expect(found).toEqual(['first.js', 'second.js']);
});

it('reports a configuration over the file limit, and one that is not UTF-8', {
  timeout: 60_000,
}, async () => {
  const repo = createRepo();
  repos.push(repo);
  const sha = repo.commit('main', {
    'a.test.js': '',
    'a/jest.config.mjs': Buffer.from([
      ...Buffer.from("export default { testRegex: 'x' }; // "),
      0xff,
    ]),
    'jest.config.js': "module.exports = { testRegex: 'x' };",
  });
  const { limitations, testFiles } = await readSnapshot(repo.path, sha, { maxFiles: 1 });
  const at = (code: string) =>
    limitations.filter((each) => each.code === code).map(({ path }) => path);

  expect(at('TEST_CONFIG_NOT_READ')).toEqual(['jest.config.js']);
  expect(at('INVALID_UTF8')).toEqual(['a/jest.config.mjs']);
  expect(testFiles.map(({ path }) => path)).toEqual(['a.test.js']);
});

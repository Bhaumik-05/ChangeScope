import type { AnalysisReport } from '@cs/contracts';
import { describe, expect, it } from 'vitest';
import { lines } from '../change/helpers.ts';
import { createRepo, type TestEntry } from '../helpers/git-repo.ts';
import { HEAD, linked } from '../impact/helpers.ts';
import { reportOf, reportOfInput } from '../report/helpers.ts';

// F09 T5: changed test files and helpers as reasons (AC12), and the order of the reasons and of the
// tests (AC13). Every expected list is worked out by hand from "Recommendations".

const manifest = { 'package.json': '{ "devDependencies": { "vitest": "5" } }\n' };
const core = (value: number) => `export function core() { return ${value}; }\n`;

async function reportFor(
  base: Record<string, TestEntry>,
  edit: Record<string, TestEntry>,
): Promise<AnalysisReport> {
  const repo = createRepo();
  try {
    return await reportOf(repo.path, repo.commit('main', base), repo.commit('main', edit));
  } finally {
    repo.remove();
  }
}

/** Rank, path, distance, status, entity without its SHA, and reason of each recommended test. */
const rowsOf = ({ testRecommendations }: AnalysisReport) =>
  testRecommendations.map((each) => [
    each.rank,
    each.testPath,
    each.distance,
    each.status,
    each.entityId.slice(41),
    each.reason,
  ]);

describe('changed test code (AC12)', { timeout: 60_000 }, () => {
  it('is a reason at distance 0, and a rename or a comment is none', async () => {
    const helper = (title: string) =>
      lines(
        "import { render } from '@testing-library/react';",
        `export function renderApp() { return render('${title}'); }`,
      );
    const inner = (value: number) =>
      lines('function check() {', `  return ${value};`, '}', 'check();');
    const renamed = lines("test('keeps its text', () => {", "  expect('a').toBe('a');", '});');
    const report = await reportFor(
      {
        ...manifest,
        'comment.test.js': 'expect(3);\n',
        'edited.test.js': 'expect(1);\n',
        'helper.js': helper('a'),
        'inner.test.js': inner(1),
        'old.test.js': renamed,
        'uses.test.js': lines("import { renderApp } from './helper.js';", 'renderApp();'),
      },
      {
        'added.test.js': 'expect([7, 8, 9]);\n',
        'comment.test.js': '// Three.\nexpect(3);\n',
        'edited.test.js': 'expect(2);\n',
        'helper.js': helper('b'),
        'inner.test.js': inner(2),
        'old.test.js': null,
        'renamed.test.js': renamed,
      },
    );

    const itself = (kind: string) => `The test file itself was ${kind}.`;
    expect(rowsOf(report)).toEqual([
      [1, 'added.test.js', 0, 'resolved', '.|added.test.js|file|added.test.js', itself('added')],
      [
        2,
        'edited.test.js',
        0,
        'resolved',
        '.|edited.test.js|file|edited.test.js',
        itself('modified'),
      ],
      [3, 'inner.test.js', 0, 'resolved', '.|inner.test.js|function|check', itself('modified')],
      [
        4,
        'uses.test.js',
        0,
        'resolved',
        '.|helper.js|function|renderApp',
        'Calls renderApp, which was modified.',
      ],
    ]);
    // A changed test file has no mapping to itself.
    expect(report.testMappings.map(({ testPath }) => testPath)).toEqual(['uses.test.js']);
    expect(report.entitiesWithoutTests).toEqual([]);
    expect(report.limitations).toEqual([]);
  });

  it('comes after changed code that the test uses, and before code that depends on it', async () => {
    const calls = (name: string, value: number) =>
      lines(`import { ${name} } from './${name}.js';`, `expect(${name}()).toBe(${value});`);
    const report = await reportFor(
      {
        ...manifest,
        'core.js': core(1),
        'user.js': lines(
          "import { core } from './core.js';",
          'export function user() { return core(); }',
        ),
        'core.test.js': calls('core', 1),
        'user.test.js': calls('user', 1),
      },
      {
        'core.js': core(2),
        'core.test.js': calls('core', 2),
        'user.test.js': calls('user', 2),
      },
    );

    expect(rowsOf(report)).toEqual([
      [
        1,
        'core.test.js',
        0,
        'resolved',
        '.|core.js|function|core',
        'Calls core, which was modified.',
      ],
      [
        2,
        'user.test.js',
        0,
        'resolved',
        '.|user.test.js|file|user.test.js',
        'The test file itself was modified.',
      ],
    ]);
    expect(report.testMappings.map(({ entityId }) => entityId.slice(41))).toEqual([
      '.|core.js|function|core',
      '.|user.js|function|user',
    ]);
  });
});

describe('the order in graphs written by hand (AC13)', () => {
  /** Each name that starts with `test` and is no target is a test file of its own. */
  function reportOn(links: string[], changed: string[]) {
    const input = linked(links, changed);
    const testFiles = [...new Set(links.map((link) => link.split(' ')[0] ?? ''))]
      .filter((name) => name.startsWith('test'))
      .map((name) => ({ path: `${name}.js`, framework: 'vitest', package: '.' }));
    return reportOfInput({ ...input, head: { ...input.head, testFiles } });
  }

  it('is distance, status and path, for the best reason of each test', () => {
    const report = reportOn(
      [
        'near -> core',
        'nearer -> core',
        'guess ~> core',
        'far -> near',
        'testA -> far',
        'testB ~> near',
        'testC -> near',
        // By code unit, a small letter comes after every capital one.
        'testa -> near',
        'testMany -> far',
        'testMany -> guess',
        'testTwo -> nearer',
        'testTwo -> near',
        'testZero -> core',
      ],
      ['core'],
    );

    const near = 'Calls near, which depends on the changed core at distance 1.';
    expect(rowsOf(report)).toEqual([
      [1, 'testZero.js', 0, 'resolved', 'core', 'Calls core, which was modified.'],
      [2, 'testC.js', 1, 'resolved', 'near', near],
      [3, 'testTwo.js', 1, 'resolved', 'near', near],
      [4, 'testa.js', 1, 'resolved', 'near', near],
      [
        5,
        'testB.js',
        1,
        'inferred',
        'near',
        'Calls near, which depends on the changed core at distance 1 (inferred).',
      ],
      [
        6,
        'testMany.js',
        1,
        'inferred',
        'guess',
        'Calls guess, which depends on the changed core at distance 1 (inferred).',
      ],
      [
        7,
        'testA.js',
        2,
        'resolved',
        'far',
        'Calls far, which depends on the changed core at distance 2.',
      ],
    ]);
    // `testMany` and `testTwo` have two mappings each.
    expect(report.testMappings).toHaveLength(9);
  });

  it('puts the change of the test file before an inferred use of changed code', () => {
    const report = reportOn(['testA ~> core'], ['core', 'testA']);

    expect(report.testRecommendations).toEqual([
      {
        testPath: 'testA.js',
        rank: 1,
        distance: 0,
        status: 'resolved',
        entityId: `${HEAD}:testA`,
        reason: 'The test file itself was modified.',
      },
    ]);
    expect(report.testMappings).toMatchObject([{ status: 'inferred' }]);
  });

  it('names the number of other causes', () => {
    const report = reportOn(
      ['user -> a', 'user -> b', 'user -> c', 'testA -> user'],
      ['c', 'b', 'a'],
    );

    expect(report.testRecommendations.map(({ reason }) => reason)).toEqual([
      'Calls user, which depends on the changed a and 2 others at distance 1.',
    ]);
  });
});

import { describe, expect, it } from 'vitest';
import { analyzeRevisions, assembleReport } from '../../src/index.ts';
import { loadParsers } from '../../src/parse/grammars.ts';
import { findTestFiles } from '../../src/tests/find-test-files.ts';
import { lines } from '../change/helpers.ts';
import { createRepo, type TestEntry, type TestRepo } from '../helpers/git-repo.ts';
import { type Order, orders, reorderInput, reversed, shuffledBy } from '../helpers/reorder.ts';
import { analyze } from '../impact/helpers.ts';
import { pointsByCode } from '../score/helpers.ts';
import { reportOf, reportOfInput } from './helpers.ts';
import { compareSample, testedSample } from './sample.ts';

// F08 T10: changes without a result (AC19) and the same bytes for the same input (AC21). Every
// expected list is worked out by hand from the samples. F09 T10: the same for its lists (AC21).

async function inRepo<T>(use: (repo: TestRepo) => Promise<T>): Promise<T> {
  const repo = createRepo();
  try {
    return await use(repo);
  } finally {
    repo.remove();
  }
}

const core = (value: number) => `export function core() { return ${value}; }\n`;
const user = lines(
  "import { core } from './core.js';",
  'export function user() { return core(); }',
);
const view = (text: string) => `<template><p>${text}</p></template>\n`;

describe('a comparison without changed entities (AC19)', { timeout: 60_000 }, () => {
  const files = { 'core.js': core(1), 'user.js': user, 'view.vue': view('a') };

  it.each<[string, Record<string, TestEntry> | undefined, boolean]>([
    ['base equal to head', undefined, false],
    [
      'only comments',
      { 'core.js': `// More.\n${core(1)}`, 'user.js': `${user}/* End. */\n` },
      false,
    ],
    ['only a file of an unsupported type', { 'view.vue': view('b') }, true],
  ])('has scores of 0 and all eight factors: %s', async (_name, edit, notFullyAnalyzed) => {
    const report = await inRepo((repo) => {
      const base = repo.commit('main', files);
      return reportOf(repo.path, base, edit ? repo.commit('main', edit) : base);
    });

    expect(report.changedEntities).toEqual([]);
    expect(report.impacts).toEqual([]);
    expect(report).toMatchObject({ structuralImpactScore: 0, heuristicRiskScore: 0 });
    expect(pointsByCode(report.scoreFactors)).toEqual({
      AFFECTED_ENTITIES: [0, 0],
      DIRECT_DEPENDENTS: [0, 0],
      IMPACT_DISTANCE: [0, 0],
      LAYERS_REACHED: [0, 0],
      STRUCTURAL_IMPACT: [0, 0],
      CHANGED_INTERFACES: [0, 0],
      ADDED_COMPLEXITY: [0, 0],
      DEPENDENCY_CYCLE: [0, 0],
    });
    const notFully = report.limitations.filter(({ code }) => code === 'CHANGE_NOT_FULLY_ANALYZED');
    expect(notFully.map(({ path }) => path)).toEqual(notFullyAnalyzed ? ['view.vue'] : []);
  });
});

describe('the same input (AC21)', { timeout: 60_000 }, () => {
  it('gives the same bytes in two runs, without the commits that only base has', async () => {
    await inRepo(async (repo) => {
      const root = repo.commit('main', { 'core.js': core(1), 'user.js': user, 'late.js': core(1) });
      const head = repo.commit('feature', { 'core.js': core(2) }, root);
      const base = repo.commit('main', { 'late.js': core(2) });

      const report = await reportOf(repo.path, 'main', 'feature');
      expect(report).toMatchObject({
        requestedBaseSha: base,
        effectiveBaseSha: root,
        headSha: head,
      });
      expect(report.changedEntities.map(({ key }) => key)).toEqual(['.|core.js|function|core']);
      expect(JSON.stringify(report)).not.toContain('late.js');

      const again = await analyzeRevisions(repo.path, 'main', 'feature');
      expect(JSON.stringify(again)).toBe(JSON.stringify(report));
    });
  });

  it('gives the same bytes with every list in another order', async () => {
    const input = await compareSample();
    const report = reportOfInput(input);
    const want = JSON.stringify(report);

    // Each kind of list has more than one item, so that its order can be wrong.
    for (const list of [
      report.changedEntities,
      report.changedEntities.find(({ key }) => key.endsWith('|two'))?.detailKinds,
      report.impacts,
      report.unresolvedReferences,
      report.unresolvedReferences.find((each) => each.candidateTargetIds.length > 1)
        ?.candidateTargetIds,
      report.limitations,
    ]) {
      expect(list?.length).toBeGreaterThan(1);
    }
    for (const [name, ofBase, ofHead] of orders) {
      const other = reorderInput(input, ofBase, ofHead);
      expect(JSON.stringify(reportOfInput(other)), name).toBe(want);
    }
  });

  it('gives the same bytes with the lists of F07 in another order', async () => {
    const input = await compareSample();
    const result = analyze(input);
    const { impacts, affected, limitations } = result;
    const other = {
      impacts: reversed(impacts),
      affected: reversed(affected),
      limitations: reversed(limitations),
    };

    expect(JSON.stringify(assembleReport(input, other))).toBe(
      JSON.stringify(assembleReport(input, result)),
    );
  });
});

describe('the lists of tests (F09 AC21)', { timeout: 60_000 }, () => {
  it('have the same bytes in two runs and with every list in another order', async () => {
    const input = await testedSample();
    const report = reportOfInput(input);
    const want = JSON.stringify(report);
    const coded = (wanted: string) => report.limitations.filter(({ code }) => code === wanted);
    for (const list of [
      report.testFiles,
      report.testMappings,
      report.testRecommendations,
      report.entitiesWithoutTests,
      coded('TEST_CONFIG_NOT_READ'),
      coded('POSSIBLE_TESTS_NOT_FOLLOWED'),
    ]) {
      expect(list.length).toBeGreaterThan(1);
    }

    expect(JSON.stringify(reportOfInput(await testedSample()))).toBe(want);
    for (const [name, ofBase, ofHead] of orders) {
      const other = reorderInput(input, ofBase, ofHead);
      expect(JSON.stringify(reportOfInput(other)), name).toBe(want);
    }
  });

  it('do not depend on the order in which files and configurations are searched', async () => {
    const parsers = await loadParsers();
    const files = ['b/a.test.js', 'a/z.it.js', 'a/a.test.js', 'a/b.js', 'c.cy.js'].map((path) => ({
      path,
      package: '.',
      modules: [],
    }));
    const configs = [
      { path: 'a/jest.config.js', text: "module.exports = { testMatch: ['**/*.it.js'] };" },
      { path: 'a/jest.config.unit.js', text: 'module.exports = f();' },
      { path: 'a/vitest.config.ts', text: 'export default f();' },
      { path: 'a/vite.config.ts', text: 'export default { test: {} };' },
      { path: 'b/vitest.workspace.ts' },
    ];
    const manifest = (...names: string[]) => ({ dependencies: new Set(names) });
    const manifests: [string, ReturnType<typeof manifest>][] = [
      ['a', manifest('jest', 'vitest')],
      ['b', manifest('vitest')],
    ];
    const search = (order: Order) =>
      findTestFiles(order(files), order(configs), new Map(order(manifests)), parsers);

    const found = search((items) => [...items]);
    expect(found.testFiles.map(({ path, framework }) => `${path} ${framework}`)).toEqual([
      'a/a.test.js jest',
      'a/z.it.js jest',
      'b/a.test.js vitest',
    ]);
    expect(found.limitations.map(({ code, path }) => path ?? code)).toEqual([
      'a/jest.config.unit.js',
      'a/vitest.config.ts',
      'b/vitest.workspace.ts',
      'UNSUPPORTED_TEST_FRAMEWORK',
    ]);
    for (const order of [reversed, shuffledBy(1), shuffledBy(7)]) {
      expect(JSON.stringify(search(order))).toBe(JSON.stringify(found));
    }
  });
});

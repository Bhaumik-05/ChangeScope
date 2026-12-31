import { describe, expect, it } from 'vitest';
import { analyzeRevisions, assembleReport } from '../../src/index.ts';
import { lines } from '../change/helpers.ts';
import { createRepo, type TestEntry, type TestRepo } from '../helpers/git-repo.ts';
import { orders, reorderInput, reversed } from '../helpers/reorder.ts';
import { analyze } from '../impact/helpers.ts';
import { pointsByCode } from '../score/helpers.ts';
import { reportOf, reportOfInput } from './helpers.ts';
import { compareSample } from './sample.ts';

// F08 T10: changes without a result (AC19) and the same bytes for the same input (AC21). Every
// expected list is worked out by hand from the samples.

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

import type { AnalysisReport } from '@cs/contracts';
import { describe, expect, it } from 'vitest';
import { createRepo, type TestEntry } from '../helpers/git-repo.ts';
import { linked } from '../impact/helpers.ts';
import { reportOf, reportOfInput } from '../report/helpers.ts';

// F09 T3: why there is no recommendation (AC18).

const manifest = { 'package.json': '{ "devDependencies": { "vitest": "5" } }\n' };
const core = (value: number) => `export function core() { return ${value}; }\n`;
const other = { 'other.js': 'export function other() { return 1; }\n' };
const threeTests = Object.fromEntries(
  ['a', 'b', 'c'].map((name) => [
    `${name}.test.js`,
    "import { other } from './other.js';\nother();\n",
  ]),
);

async function reportFor(
  base: Record<string, TestEntry>,
  edit?: Record<string, TestEntry>,
): Promise<AnalysisReport> {
  const repo = createRepo();
  try {
    const baseSha = repo.commit('main', base);
    return await reportOf(repo.path, baseSha, edit ? repo.commit('main', edit) : baseSha);
  } finally {
    repo.remove();
  }
}

describe('a comparison without a recommended test (AC18)', { timeout: 60_000 }, () => {
  it('says that head has no test file', async () => {
    const report = await reportFor(
      { ...manifest, 'core.js': core(1), 'core.test.js': 'core();\n' },
      { 'core.js': core(2), 'core.test.js': null },
    );

    expect(report.testFiles).toEqual([]);
    expect(report.testMappings).toEqual([]);
    expect(report.testRecommendations).toEqual([]);
    expect(report.entitiesWithoutTests).toEqual([`${report.headSha}:.|core.js|function|core`]);
    expect(report.limitations).toEqual([
      { code: 'NO_TEST_FILES', message: expect.stringMatching(/no .*test file/i) },
    ]);
  });

  it('says how many test files do not reach the change', async () => {
    const report = await reportFor(
      { ...manifest, ...other, ...threeTests, 'core.js': core(1) },
      { 'core.js': core(2) },
    );

    expect(report.testFiles).toHaveLength(3);
    expect(report.testMappings).toEqual([]);
    expect(report.testRecommendations).toEqual([]);
    expect(report.entitiesWithoutTests).toEqual([`${report.headSha}:.|core.js|function|core`]);
    expect(report.limitations).toEqual([
      { code: 'NO_MATCHING_TEST', message: expect.stringMatching(/\b3\b/) },
    ]);
  });

  it('says so too when a production file was only renamed', async () => {
    const report = await reportFor(
      { ...manifest, ...other, ...threeTests, 'core.js': core(1) },
      { 'core.js': null, 'renamed.js': core(1) },
    );

    expect(report.changedEntities).toHaveLength(1);
    expect(report.testRecommendations).toEqual([]);
    expect(report.entitiesWithoutTests).toEqual([]);
    expect(report.limitations).toEqual([
      { code: 'NO_MATCHING_TEST', message: expect.stringMatching(/\b3\b/) },
    ]);
  });

  it('has neither when nothing changed', async () => {
    const report = await reportFor({ ...manifest, ...other, ...threeTests });

    expect(report.testFiles).toHaveLength(3);
    expect(report).toMatchObject({
      testMappings: [],
      testRecommendations: [],
      entitiesWithoutTests: [],
      limitations: [],
    });
  });

  it('does not list test code as code without a test', () => {
    const report = reportOfInput(linked(['user -> testHelper'], ['testHelper', 'core']));

    expect(report.entitiesWithoutTests.map((id) => id.slice(41))).toEqual(['core', 'user']);
  });
});

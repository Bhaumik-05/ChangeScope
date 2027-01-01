import type { AnalysisReport } from '@cs/contracts';
import { describe, expect, it } from 'vitest';
import { lines } from '../change/helpers.ts';
import { reportOfInput } from '../report/helpers.ts';
import { linkedTests, reportFor, vitest } from './helpers.ts';

// F09 T7: tests that were not read, or not fully (AC19). Every expected list is worked out by hand.

const core = (value: number) => `export function core() { return ${value}; }\n`;
const valid = lines("import { core } from './core.js';", 'core();');
/** The error is around the only use of `core`. */
const broken = lines("import { core } from './core.js';", 'const = [ core( ;');

const limitationsAt = ({ limitations }: AnalysisReport, path: string) =>
  limitations.flatMap(({ code, path: at, revisions }) => (at === path ? [[code, revisions]] : []));

describe('a test that could not be read fully (AC19)', { timeout: 60_000 }, () => {
  it('is listed and not recommended when both revisions have the same syntax error', async () => {
    const report = await reportFor(
      { ...vitest, 'core.js': core(1), 'a.test.js': broken },
      { 'core.js': core(2) },
    );

    expect(report.testFiles.map(({ path }) => path)).toEqual(['a.test.js']);
    expect(report.testMappings).toEqual([]);
    expect(report.testRecommendations).toEqual([]);
    expect(limitationsAt(report, 'a.test.js')).toContainEqual(['PARSE_ERROR', ['base', 'head']]);
  });

  it('is recommended for its own change when the error is new', async () => {
    const report = await reportFor(
      { ...vitest, 'core.js': core(1), 'a.test.js': valid },
      { 'core.js': core(2), 'a.test.js': broken },
    );

    expect(report.testRecommendations).toMatchObject([
      { testPath: 'a.test.js', distance: 0, reason: 'The test file itself was modified.' },
    ]);
    expect(limitationsAt(report, 'a.test.js')).toContainEqual(['PARSE_ERROR', ['head']]);
  });

  it('is no test file when it is too large', async () => {
    const report = await reportFor(
      {
        ...vitest,
        'core.js': core(1),
        'a.test.js': `${valid}// ${'x'.repeat(1_100_000)}\n`,
      },
      { 'core.js': core(2) },
    );

    expect(report.testFiles).toEqual([]);
    expect(report.testRecommendations).toEqual([]);
    expect(limitationsAt(report, 'a.test.js')).toEqual([['FILE_TOO_LARGE', ['base', 'head']]]);
  });
});

it('leaves out the test of an entity that the limit of impact cut off', () => {
  const report = reportOfInput(
    linkedTests(['testA -> far', 'far -> near', 'near -> core'], ['core']),
    {
      maxDepth: 1,
    },
  );

  expect(report.testMappings).toEqual([]);
  expect(report.testRecommendations).toEqual([]);
  expect(report.limitations.map(({ code }) => code)).toEqual([
    'IMPACT_DEPTH_LIMIT',
    'IMPACT_DEPTH_LIMIT',
    'NO_MATCHING_TEST',
  ]);
});

import type { AnalysisReport } from '@cs/contracts';
import { expect, it } from 'vitest';
import { lines } from '../change/helpers.ts';
import { reportFor } from './helpers.ts';

// F09 T10: the tests of a project never count towards its scores (AC22).

const core = (value: number) =>
  `export function core(a) {\n  return a ? ${value} : 0;\n}\n${value > 1 ? 'export const more = (b) => b || 1;\n' : ''}`;
const production = {
  'package.json': '{ "devDependencies": { "jest": "30" }, "dependencies": { "express": "5" } }\n',
  'core.js': core(1),
  'user.js': lines(
    "import { core } from './core.js';",
    'export function user() { return core(1); }',
  ),
};
/** A test by its name, one by its folder alone, and a helper that is in a cycle with the first. */
const tests = {
  'core.test.js': lines(
    "import { core } from './core.js';",
    "import { help } from './help.js';",
    'export const again = () => help();',
    'core(2);',
  ),
  '__tests__/user.js': lines("import { user } from '../user.js';", 'user();'),
  'help.js': lines(
    "import '@testing-library/react';",
    "import { user } from './user.js';",
    "import { again } from './core.test.js';",
    'export function help() { user(); again(); }',
  ),
};
const scoresOf = (report: AnalysisReport) => ({
  structuralImpactScore: report.structuralImpactScore,
  heuristicRiskScore: report.heuristicRiskScore,
  scoreFactors: report.scoreFactors,
});

it('gives equal scores and factors with and without tests', { timeout: 60_000 }, async () => {
  const edit = { 'core.js': core(2) };
  const alone = await reportFor(production, edit);
  const tested = await reportFor({ ...production, ...tests }, edit);

  // The tests are there and use what changed.
  expect(alone.testFiles).toEqual([]);
  expect(tested.testRecommendations.map(({ testPath }) => testPath)).toEqual([
    'core.test.js',
    '__tests__/user.js',
  ]);
  // So the comparison is not one of zeros.
  expect(alone.structuralImpactScore).toBeGreaterThan(0);
  expect(alone.heuristicRiskScore).toBeGreaterThan(0);

  expect(scoresOf(tested)).toEqual(scoresOf(alone));
});

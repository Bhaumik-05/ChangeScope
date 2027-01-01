import type { AnalysisReport, Range } from '@cs/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { lines } from '../change/helpers.ts';
import { linked } from '../impact/helpers.ts';
import { reportOfInput } from '../report/helpers.ts';
import { pointsByCode } from '../score/helpers.ts';
import { reportFor } from './helpers.ts';

// F09 T4: which uses link a test to an entity (AC9), which do not (AC10), chains through test code
// (AC11), and test files that only their framework shows (AC8). Ranges are counted by hand.

const options = { timeout: 60_000 };
const lists = (...names: string[]) =>
  `${JSON.stringify({ devDependencies: Object.fromEntries(names.map((name) => [name, '1'])) })}\n`;
const core = (value: number) => `export function core() { return ${value}; }\n`;

/** A range within one line. */
const at = (line: number, startColumn: number, endColumn: number): Range => ({
  startLine: line,
  startColumn,
  endLine: line,
  endColumn,
});

/** An ID without its SHA, package and path. */
const shortId = (id: string) => id.split('|').slice(2).join(' ') || id.slice(41);

const mappingsOf = ({ testMappings }: AnalysisReport) =>
  testMappings.map(({ testPath, entityId, evidence, status }) => [
    testPath,
    shortId(entityId),
    evidence,
    status,
  ]);

const recommendedOf = ({ testRecommendations }: AnalysisReport) =>
  testRecommendations.map(({ testPath, distance, status, reason }) => [
    testPath,
    distance,
    status,
    reason,
  ]);

describe('each kind of use (AC9)', options, () => {
  let report: AnalysisReport;

  beforeAll(async () => {
    report = await reportFor(
      {
        'package.json': lists('vitest'),
        'setup.js': 'start(1);\n',
        'core.js': core(1),
        'Page.jsx': 'export function Page() { return <p>1</p>; }\n',
        'types.ts': 'export interface Order { id: number; }\n',
        'api.js': 'export function load() { return 1; }\n',
        'imports.test.js': "import './setup.js';\n",
        'calls.test.js': lines("import { core } from './core.js';", 'core();'),
        'renders.test.jsx': lines("import { Page } from './Page.jsx';", 'render(<Page />);'),
        'uses.test.ts': lines(
          "import type { Order } from './types.ts';",
          'const order: Order = { id: 1 };',
        ),
        'nested.test.js': lines(
          "import { core } from './core.js';",
          'function check() {',
          '  core();',
          '}',
          'check();',
        ),
        'mocked.test.js': lines(
          "import { vi } from 'vitest';",
          "import { load } from './api.js';",
          "vi.mock('./api.js');",
          'load();',
        ),
      },
      {
        'setup.js': 'start(2);\n',
        'core.js': core(2),
        'Page.jsx': 'export function Page() { return <p>2</p>; }\n',
        'types.ts': 'export interface Order { id: string; }\n',
        'api.js': 'export function load() { return 2; }\n',
      },
    );
  }, options.timeout);

  it('gives one mapping with the range of that use', () => {
    expect(mappingsOf(report)).toEqual([
      ['calls.test.js', 'function core', at(2, 1, 7), 'resolved'],
      ['imports.test.js', 'file setup.js', at(1, 1, 20), 'resolved'],
      ['mocked.test.js', 'function load', at(4, 1, 7), 'resolved'],
      ['nested.test.js', 'function core', at(3, 3, 9), 'resolved'],
      ['renders.test.jsx', 'component Page', at(2, 8, 16), 'resolved'],
      ['uses.test.ts', 'interface Order', at(2, 14, 19), 'resolved'],
    ]);
  });

  it('says how the test uses the entity', () => {
    expect(recommendedOf(report)).toEqual([
      ['calls.test.js', 0, 'resolved', 'Calls core, which was modified.'],
      ['imports.test.js', 0, 'resolved', 'Imports setup.js, which was modified.'],
      ['mocked.test.js', 0, 'resolved', 'Calls load, which was modified.'],
      ['nested.test.js', 0, 'resolved', 'Calls core, which was modified.'],
      ['renders.test.jsx', 0, 'resolved', 'Renders Page, which was modified.'],
      ['uses.test.ts', 0, 'resolved', 'Uses Order, which was modified.'],
    ]);
  });
});

it('links neither an import alone nor a shared name (AC10)', options, async () => {
  const two = 'export function two() { return 1; }\n';
  const report = await reportFor(
    {
      'package.json': lists('vitest'),
      'core.js': `${core(1)}${two}`,
      'other/core.js': core(1),
      'import.test.js': lines("import { core, two } from './core.js';", 'two();'),
      'name.test.js': lines("import { core } from './other/core.js';", 'core();'),
    },
    { 'core.js': `${core(2)}${two}` },
  );

  expect(report.changedEntities.map(({ key }) => key)).toEqual(['.|core.js|function|core']);
  expect(report.testFiles).toHaveLength(2);
  expect(report.testMappings).toEqual([]);
  expect(report.testRecommendations).toEqual([]);
  expect(report.entitiesWithoutTests.map(shortId)).toEqual(['function core']);
});

it('follows a helper with the role `test` (AC11)', options, async () => {
  const page = (text: string) => `export function Page() { return <p>${text}</p>; }\n`;
  const report = await reportFor(
    {
      'package.json': lists('vitest'),
      'Page.jsx': page('a'),
      'helper.jsx': lines(
        "import { render } from '@testing-library/react';",
        "import { Page } from './Page.jsx';",
        'export function renderApp() {',
        '  return render(<Page />);',
        '}',
      ),
      'page.test.js': lines(
        "import { renderApp } from './helper.jsx';",
        "test('shows the page', () => {",
        '  renderApp();',
        '});',
      ),
    },
    { 'Page.jsx': page('b') },
  );

  expect(mappingsOf(report)).toEqual([
    ['page.test.js', 'component Page', at(3, 3, 14), 'resolved'],
  ]);
  expect(recommendedOf(report)).toEqual([
    ['page.test.js', 1, 'resolved', 'Through test code, renders Page, which was modified.'],
  ]);
});

describe('chains in graphs written by hand (AC11)', () => {
  /** `core` is modified and `testA.js` is the test file. Names that start with `test` are test code. */
  function reportOn(links: Record<string, Range | undefined>, changed = ['core']) {
    const input = linked(Object.keys(links), changed);
    for (const { index } of [input.base, input.head]) {
      for (const [i, range] of Object.values(links).entries()) {
        const link = index.dependencies[i];
        if (link && range) link.evidence = [range];
      }
    }
    const testFiles = [{ path: 'testA.js', framework: 'vitest', package: '.' }];
    return reportOfInput({ ...input, head: { ...input.head, testFiles } });
  }
  const chain = (...links: string[]) => Object.fromEntries(links.map((link) => [link, undefined]));
  /** Distance, status and first line of the only mapping, which is to `core`. */
  const only = (report: AnalysisReport) => {
    expect(report.testMappings.map(({ entityId }) => shortId(entityId))).toEqual(['core']);
    const [mapping] = report.testMappings;
    const [recommendation] = report.testRecommendations;
    return [recommendation?.distance, mapping?.status, mapping?.evidence.startLine];
  };

  it('ends on helpers that call each other, and counts each in between', () => {
    const report = reportOn(
      chain('testA -> testB', 'testB -> testC', 'testC -> testB', 'testC -> core'),
    );

    expect(only(report)).toEqual([2, 'resolved', 1]);
  });

  it.each([
    ['testA ~> testB', 'testB -> core'],
    ['testA -> testB', 'testB ~> core'],
  ])('is inferred with the link %s, then %s', (...links) => {
    const report = reportOn(chain(...links));

    expect(only(report)).toEqual([1, 'inferred', 1]);
    expect(report.testRecommendations[0]?.reason).toBe(
      'Through test code, calls core, which was modified (inferred).',
    );
  });

  it('takes the fewest links before a resolved chain', () => {
    const report = reportOn(chain('testA ~> core', 'testA -> testB', 'testB -> core'));

    expect(only(report)).toEqual([0, 'inferred', 1]);
  });

  it('takes a resolved chain before an earlier one, and the earlier of two inferred ones', () => {
    const upToD = {
      'testA ~> testB': at(3, 1, 2),
      'testA -> testC': at(5, 1, 2),
      'testB -> testD': undefined,
      'testC -> testD': undefined,
    };

    expect(only(reportOn({ ...upToD, 'testD -> core': undefined }))).toEqual([2, 'resolved', 5]);
    expect(only(reportOn({ ...upToD, 'testD ~> core': undefined }))).toEqual([2, 'inferred', 3]);
  });

  it('stops at the first production entity', () => {
    const report = reportOn(chain('testA -> testB', 'testB -> user', 'user -> core'));

    expect(report.testMappings.map(({ entityId }) => shortId(entityId))).toEqual(['user']);
    expect(recommendedOf(report)).toEqual([
      [
        'testA.js',
        2,
        'resolved',
        'Through test code, calls user, which depends on the changed core at distance 1.',
      ],
    ]);
    expect(report.entitiesWithoutTests).toEqual([]);
  });
});

describe('a test that only its framework shows (AC8)', options, () => {
  const files = (...modules: string[]) => ({
    'server/package.json': lists('express', ...modules),
    'server/core.js': core(1),
    'server/__tests__/order.js': lines("import { core } from '../core.js';", 'core();'),
  });
  const edit = { 'server/core.js': core(2) };

  it('is recommended, and is no impact and no part of a score', async () => {
    const withJest = files('jest');
    const { 'server/__tests__/order.js': _test, ...withoutTest } = withJest;
    const [report, alone] = await Promise.all([
      reportFor(withJest, edit),
      reportFor(withoutTest, edit),
    ]);

    expect(recommendedOf(report)).toEqual([
      ['server/__tests__/order.js', 0, 'resolved', 'Calls core, which was modified.'],
    ]);
    expect(report.impacts).toEqual([]);
    expect(report.scoreFactors).toEqual(alone.scoreFactors);
  });

  it('is an impact in a package without Jest', async () => {
    const report = await reportFor(files(), edit);

    expect(report.testFiles).toEqual([]);
    expect(report.testRecommendations).toEqual([]);
    expect(report.impacts.map(({ revision }) => revision)).toEqual(['base', 'head']);
    expect(pointsByCode(report.scoreFactors)).toMatchObject({ AFFECTED_ENTITIES: [1, 0.7] });
  });
});

it('takes one of two links between the same two entities, in the order of F07', () => {
  const input = linked(['testA -> core', 'testA -> core'], ['core']);
  for (const { index } of [input.base, input.head]) {
    const [call, use] = index.dependencies;
    if (!call || !use) throw new Error('two links');
    // F07 takes a resolved link first, whatever its place in the file.
    Object.assign(call, { status: 'inferred', evidence: [at(1, 1, 2)] });
    Object.assign(use, { type: 'REFERENCES', evidence: [at(5, 1, 2)] });
  }
  const testFiles = [{ path: 'testA.js', framework: 'vitest', package: '.' }];
  const report = reportOfInput({ ...input, head: { ...input.head, testFiles } });

  expect(mappingsOf(report)).toEqual([['testA.js', 'core', at(5, 1, 2), 'resolved']]);
  expect(recommendedOf(report)).toEqual([
    ['testA.js', 0, 'resolved', 'Uses core, which was modified.'],
  ]);
});

import type { AnalysisReport } from '@cs/contracts';
import { beforeAll, describe, expect, it } from 'vitest';
import { lines } from '../change/helpers.ts';
import { entityIn, reportFor, reportOfLinks, vitest } from './helpers.ts';

// F09 T6: mappings of base and head (AC14, AC15). Every expected list is worked out by hand.

const mappingsOf = (report: AnalysisReport) =>
  report.testMappings.map(({ testPath, entityId, evidence }) => [
    testPath,
    entityIn(report, entityId),
    evidence.startLine,
  ]);

const rowsOf = (report: AnalysisReport) =>
  report.testRecommendations.map(({ testPath, distance, entityId, reason }) => [
    testPath,
    distance,
    entityIn(report, entityId),
    reason,
  ]);

describe('deleted code and tests (AC14)', { timeout: 60_000 }, () => {
  const kept = (value: number) => `export function kept() { return ${value}; }\n`;
  const deep = (value: number) =>
    lines(
      `export function d0() { return ${value}; }`,
      'export function d1() { return d0(); }',
      'export function d2() { return d1(); }',
      'export function d3() { return d2(); }',
    );
  /** `gone` is called in the line after its import. */
  const callsGone = (title: string) =>
    lines("import { gone } from './core.js';", 'gone();', `test('${title}', () => {});`);
  let report: AnalysisReport;

  beforeAll(async () => {
    report = await reportFor(
      {
        ...vitest,
        'core.js': `${kept(1)}export function gone() { return 1; }\n`,
        'deep.js': deep(1),
        'user.js': lines(
          "import { gone } from './core.js';",
          "import { d3 } from './deep.js';",
          'export function user() { return gone() + d3(); }',
        ),
        'deleted.test.js': callsGone('is deleted as well'),
        'direct.test.js': callsGone('stays as it is'),
        'edited.test.js': lines("import { kept } from './core.js';", 'kept();'),
        'old.test.js': callsGone('gets another name'),
        'user.test.js': lines("import { user } from './user.js';", 'user();'),
      },
      {
        'core.js': kept(2),
        'deep.js': deep(2),
        'deleted.test.js': null,
        'edited.test.js': 'expect(1);\n',
        'new.test.js': callsGone('gets another name'),
        'old.test.js': null,
      },
    );
  }, 60_000);

  it('keeps the mappings of base to what head lost, and only of tests that head has', () => {
    expect(report.testFiles.map(({ path }) => path)).toEqual([
      'direct.test.js',
      'edited.test.js',
      'new.test.js',
      'user.test.js',
    ]);
    // In head `user` is at distance 4 of `d0`, in base at distance 1 of `gone`.
    expect(mappingsOf(report)).toEqual([
      ['direct.test.js', 'base .|core.js|function|gone', 2],
      ['new.test.js', 'base .|core.js|function|gone', 2],
      ['user.test.js', 'base .|user.js|function|user', 2],
    ]);
  });

  it('recommends by them, and says so', () => {
    const gone = 'In the base revision, calls gone, which was deleted.';
    expect(rowsOf(report)).toEqual([
      ['direct.test.js', 0, 'base .|core.js|function|gone', gone],
      [
        'edited.test.js',
        0,
        'head .|edited.test.js|file|edited.test.js',
        'The test file itself was modified.',
      ],
      ['new.test.js', 0, 'base .|core.js|function|gone', gone],
      [
        'user.test.js',
        1,
        'base .|user.js|function|user',
        'In the base revision, calls user, which depends on the changed gone at distance 1.',
      ],
    ]);
  });

  it('judges an entity with a head side by head alone', () => {
    // `edited.test.js` used `kept` in base only.
    expect(report.entitiesWithoutTests.map((id) => entityIn(report, id))).toEqual([
      'head .|core.js|function|kept',
    ]);
  });
});

describe('one mapping for both revisions (AC15)', () => {
  const only = (report: AnalysisReport) => {
    expect(report.testMappings).toHaveLength(1);
    expect(report.testRecommendations).toHaveLength(1);
    const [mapping] = report.testMappings;
    const [recommendation] = report.testRecommendations;
    expect(recommendation?.entityId).toBe(mapping?.entityId);
    return [
      entityIn(report, mapping?.entityId ?? ''),
      recommendation?.distance,
      recommendation?.status,
    ];
  };

  it('has the head ID when both are equal', () => {
    expect(only(reportOfLinks(['testA -> core'], ['core']))).toEqual(['head core', 0, 'resolved']);
  });

  it.each([
    ['nearer in base', ['user -> core'], ['user -> a', 'a -> core'], ['base user', 1, 'resolved']],
    ['nearer in head', ['user -> a', 'a -> core'], ['user -> core'], ['head user', 1, 'resolved']],
    ['resolved in base', ['user -> core'], ['user ~> core'], ['base user', 1, 'resolved']],
    ['resolved in head', ['user ~> core'], ['user -> core'], ['head user', 1, 'resolved']],
    ['affected in base only', ['user -> core'], ['user -> b'], ['base user', 1, 'resolved']],
  ])('is the better one: %s', (_name, inBase, inHead, expected) => {
    const test = 'testA -> user';

    expect(only(reportOfLinks([test, ...inBase], ['core'], [test, ...inHead]))).toEqual(expected);
  });

  it('is none for an entity that the test uses in base only', () => {
    const report = reportOfLinks(
      ['testA -> user', 'user -> core'],
      ['core'],
      ['testA -> other', 'user -> core'],
    );

    expect(report.testMappings).toEqual([]);
    expect(report.testRecommendations).toEqual([]);
  });

  it('puts an entity of head before one of base as the reason of a test', () => {
    // `gone` is in base only, and its ID is the smaller one.
    const report = reportOfLinks(
      ['testA -> user', 'testA -> gone', 'user -> core', 'gone -> core'],
      ['core'],
      ['testA -> user', 'user -> core'],
    );

    expect(report.testMappings.map(({ entityId }) => entityIn(report, entityId))).toEqual([
      'base gone',
      'head user',
    ]);
    expect(rowsOf(report)).toEqual([
      ['testA.js', 1, 'head user', 'Calls user, which depends on the changed core at distance 1.'],
    ]);
  });
});

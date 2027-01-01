import type { AnalysisReport } from '@cs/contracts';
import { expect, it } from 'vitest';
import { lines } from '../change/helpers.ts';
import { withReferences } from '../impact/helpers.ts';
import { reportOfInput } from '../report/helpers.ts';
import { linkedTests, reportFor, vitest } from './helpers.ts';

// F09 T7: changed code that a test may use, but not provably (AC17). Worked out by hand.

const notFollowed = ({ limitations }: AnalysisReport) =>
  limitations.filter(({ code }) => code === 'POSSIBLE_TESTS_NOT_FOLLOWED');

it('counts the test files of a call that may mean a changed method', {
  timeout: 60_000,
}, async () => {
  const saving = (name: string, value: number) =>
    lines(`export class ${name} {`, `  save() { return ${value}; }`, '}');
  const saves = lines('function store(x) {', '  return x.save();', '}', 'store();');
  const report = await reportFor(
    {
      ...vitest,
      'cart.js': saving('Cart', 1),
      'order.js': saving('Order', 1),
      'a.test.js': saves,
      'b.test.js': saves,
    },
    { 'cart.js': saving('Cart', 2) },
  );

  expect(report.testMappings).toEqual([]);
  expect(report.testRecommendations).toEqual([]);
  // `Order.save` is a candidate too, but it is neither changed nor affected.
  expect(notFollowed(report)).toEqual([
    {
      code: 'POSSIBLE_TESTS_NOT_FOLLOWED',
      message: expect.stringMatching(/Cart\.save in head.*\b2\.$/),
      path: 'cart.js',
      range: { startLine: 2, startColumn: 3, endLine: 2, endColumn: 23 },
      revisions: ['head'],
    },
  ]);
  expect(report.limitations.map(({ code }) => code)).toContain('NO_MATCHING_TEST');
});

/**
 * Entity, revision and number of each limitation. `core` and `other` are changed. Each source that
 * starts with `test` is a test file, and each other name that does is a helper.
 */
function countsOf(
  links: string[],
  references: string[],
  { headLinks = links, headReferences = references, changed = ['core', 'other'] } = {},
) {
  const input = withReferences(linkedTests(links, changed, headLinks), references, headReferences);
  return notFollowed(reportOfInput(input)).map(({ message, path, revisions }) => [
    path,
    revisions,
    Number(/(\d+)\.$/.exec(message)?.[1]),
  ]);
}

it.each<[string, string[], string[], [string, string[], number][]]>([
  [
    'two tests',
    ['testA -> x', 'testB -> x'],
    ['testA ? core', 'testB ? core x'],
    [['core.js', ['head'], 2]],
  ],
  [
    'a test with two such calls',
    ['testA -> x'],
    ['testA ? core', 'testA ? core x'],
    [['core.js', ['head'], 1]],
  ],
  [
    'one of two that is recommended for another reason',
    ['testA -> other', 'testB -> x'],
    ['testA ? core', 'testB ? core'],
    [['core.js', ['head'], 1]],
  ],
  [
    'two that are recommended for another reason',
    ['testA -> other', 'testB -> other'],
    ['testA ? core', 'testB ? core'],
    [],
  ],
  [
    'a call in a helper of two tests',
    ['testA -> testHelper', 'testB -> testHelper'],
    ['testHelper ? core'],
    [['core.js', ['head'], 2]],
  ],
  [
    'a call in a helper whose only test is recommended',
    ['testA -> testHelper', 'testA -> other'],
    ['testHelper ? core'],
    [],
  ],
  ['a helper that no test uses', ['testA -> x'], ['testHelper ? core'], []],
  [
    'two entities',
    ['testA -> x', 'user -> core'],
    ['testA ? user core'],
    [
      ['core.js', ['head'], 1],
      ['user.js', ['head'], 1],
    ],
  ],
  ['an entity that is not relevant', ['testA -> x'], ['testA ? x'], []],
])('counts %s', (_name, links, references, expected) => {
  expect(countsOf(links, references)).toEqual(expected);
});

it('leaves out a call of production code, and one that may mean test code', () => {
  // The call in `user` is for F07 to report.
  expect(countsOf(['testA -> user'], ['user ? core'])).toEqual([]);
  expect(countsOf(['testA -> x'], ['testA ? testHelper'], { changed: ['testHelper'] })).toEqual([]);
});

it('takes the entity in base only when it is not relevant in head', () => {
  const links = ['testA -> x', 'user -> core'];
  const reference = ['testA ? user'];

  expect(countsOf(links, reference, { headLinks: ['testA -> x'], headReferences: [] })).toEqual([
    ['user.js', ['base'], 1],
  ]);
  // `user` is affected in head, where the test may not use it any more.
  expect(countsOf(links, reference, { headReferences: [] })).toEqual([]);
});

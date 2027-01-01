import type { AnalysisReport } from '@cs/contracts';
import { expect, it } from 'vitest';
import { lines } from '../change/helpers.ts';
import { reportOfInput } from '../report/helpers.ts';
import { entityIn, linkedTests, reportFor, reportOfLinks, vitest } from './helpers.ts';

// F09 T6: the entities that no test reaches (AC16). Every expected list is worked out by hand.

const options = { timeout: 60_000 };
const listed = (report: AnalysisReport) =>
  report.entitiesWithoutTests.map((id) => entityIn(report, id));
const calls = (name: string, file: string) =>
  lines(`import { ${name} } from './${file}.js';`, `${name}();`);
const give = (name: string, value: string | number) =>
  `export function ${name}() { return ${value}; }\n`;

it('lists changed and affected code that no test of its revision reaches', options, async () => {
  const user = (name: string) => `import { core } from './core.js';\n${give(name, 'core()')}`;
  const helper = (title: string) =>
    lines("import { render } from '@testing-library/react';", `render('${title}');`);
  const plain = lines('export const colors = [', "  'red',", "  'green',", '];');
  const report = await reportFor(
    {
      ...vitest,
      'core.js': give('core', 1),
      'user.js': user('user'),
      'alone.js': user('alone'),
      'lib.js': `${give('stays', 1)}${give('lost', 1)}${give('seen', 1)}`,
      'plain.js': plain,
      'helper.js': helper('a'),
      'user.test.js': calls('user', 'user'),
      'lost.test.js': calls('lost', 'lib'),
      'seen.test.js': calls('seen', 'lib'),
    },
    {
      'core.js': give('core', 2),
      'lib.js': give('stays', 1),
      'plain.js': null,
      'moved.js': plain,
      'helper.js': helper('b'),
      'lost.test.js': null,
    },
  );

  expect(report.changedEntities.map(({ key, changeKind }) => `${changeKind} ${key}`)).toEqual([
    'modified .|core.js|function|core',
    'modified .|helper.js|file|helper.js',
    'deleted .|lib.js|function|lost',
    'deleted .|lib.js|function|seen',
    'deleted .|lost.test.js|file|lost.test.js',
    'modified .|moved.js|file|moved.js',
  ]);
  // `core` is reached through `user`, and `seen` by a test that head still has.
  const want = ['base .|lib.js|function|lost', 'head .|alone.js|function|alone'];
  expect(listed(report).sort()).toEqual(want);
  expect(report.entitiesWithoutTests).toEqual([...report.entitiesWithoutTests].sort());
});

it('judges an entity that head could not analyze by base', options, async () => {
  const tooLarge = `// ${'x'.repeat(1_100_000)}\n`;
  const report = await reportFor(
    {
      ...vitest,
      'big.js': give('big', 1),
      'reader.js': calls('big', 'big'),
      'wide.js': give('wide', 1),
      'wide.test.js': calls('wide', 'wide'),
    },
    { 'big.js': tooLarge, 'wide.js': tooLarge },
  );

  // `reader.js` is affected in base only, and is in head too.
  expect(listed(report).sort()).toEqual([
    'base .|big.js|file|big.js',
    'head .|reader.js|file|reader.js',
  ]);
  expect(
    report.testRecommendations.map(({ entityId, reason }) => [entityIn(report, entityId), reason]),
  ).toEqual([
    ['base .|wide.js|file|wide.js', 'In the base revision, imports wide.js, which was modified.'],
  ]);
});

it('never lists a package', () => {
  const input = linkedTests(['testA -> other'], ['core']);
  for (const { index } of [input.base, input.head]) {
    for (const entity of index.entities) if (entity.name === 'core') entity.kind = 'package';
  }

  expect(reportOfInput(input).entitiesWithoutTests).toEqual([]);
});

it('follows a chain further than the limit of impact', () => {
  const names = Array.from({ length: 11 }, (_, i) => `f${i + 1}`);
  const links = ['testA', ...names].map((name, i) => `${name} -> ${names[i] ?? 'core'}`);
  expect(links).toHaveLength(12);
  const report = reportOfLinks(links, ['core']);

  expect(report.entitiesWithoutTests).toEqual([]);
  expect(report.testRecommendations).toEqual([]);
  expect(report.limitations.map(({ code }) => code)).toEqual([
    'IMPACT_DEPTH_LIMIT',
    'IMPACT_DEPTH_LIMIT',
    'NO_MATCHING_TEST',
  ]);
});

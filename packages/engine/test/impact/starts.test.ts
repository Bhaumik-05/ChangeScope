import { describe, expect, it } from 'vitest';
import { compareFiles, lines } from '../change/helpers.ts';
import type { TestEntry } from '../helpers/git-repo.ts';
import { analyze, rowsIn } from './helpers.ts';

// F07 T5: impact from a changed file, and which files are no start (AC14). Every expected row is
// worked out by hand from the sample.

/** The rows of both revisions, and what F06 says of each file, as `core.js: body [reason]`. */
async function impactOf(base: Record<string, TestEntry>, head: Record<string, TestEntry>) {
  const input = await compareFiles(base, head);
  const { impacts } = analyze(input);
  const files = input.changes.changedEntities
    .filter(({ key }) => key.includes('|file|'))
    .map(({ key, detailKinds, fallbackReason }) =>
      [
        `${key.split('|')[1]}:`,
        ...detailKinds,
        ...(fallbackReason ? [`[${fallbackReason}]`] : []),
      ].join(' '),
    );
  return { files, base: rowsIn('base', impacts), head: rowsIn('head', impacts) };
}

const core = (log: number, one = 'return 1;') =>
  lines(
    'export function one() {',
    `  ${one}`,
    '}',
    'export function two() {',
    '  return 2;',
    '}',
    `console.log(${log});`,
  );
const importOf = (...paths: string[]) => lines(...paths.map((path) => `import './${path}';`));

describe('a changed file (AC14)', { timeout: 60_000 }, () => {
  const chain = {
    'core.js': core(1),
    'extra.js': 'export const extra = 1;\n',
    'mid.js': importOf('core.js'),
    'top.js': importOf('mid.js'),
  };
  const rows = [
    'file mid.js -> file core.js (file core.js)',
    'file top.js -> file mid.js -> file core.js (file core.js)',
  ];

  it('that was edited outside any entity spreads step by step', async () => {
    expect(await impactOf(chain, { 'core.js': core(2) })).toEqual({
      files: ['core.js: body'],
      base: rows,
      head: rows,
    });
  });

  it('spreads also when only an import was added', async () => {
    expect(await impactOf(chain, { 'core.js': importOf('extra.js') + core(1) })).toEqual({
      files: ['core.js: imports'],
      base: rows,
      head: rows,
    });
  });

  it('spreads when a syntax error hides what changed', async () => {
    expect(await impactOf(chain, { 'core.js': core(1, 'return 1 + ;') })).toEqual({
      files: ['core.js: [syntax-error]'],
      base: rows,
      head: rows,
    });
  });

  it('that is not analyzed in head spreads in base only', async () => {
    // Longer than the 1 MiB that is read.
    const large = `// ${'x'.repeat(1_048_576)}\n`;

    expect(await impactOf(chain, { 'core.js': large })).toEqual({
      files: ['core.js: [not-analyzed]'],
      base: rows,
      head: [],
    });
  });
});

describe('a renamed file (AC14)', { timeout: 60_000 }, () => {
  /** What imports the old path and the new one, so that it is not edited itself. */
  const user = { 'user.js': importOf('old.js', 'new.js') };

  it('causes no impact when it was only renamed', async () => {
    expect(
      await impactOf({ 'old.js': core(1), ...user }, { 'old.js': null, 'new.js': core(1) }),
    ).toEqual({ files: ['new.js: renamed'], base: [], head: [] });
  });

  it('is affected, and passes on, a change in a file that it imports', async () => {
    const renamed = importOf('core.js') + core(5);

    expect(
      await impactOf(
        { 'core.js': core(1), 'old.js': renamed, ...user },
        { 'core.js': core(2), 'old.js': null, 'new.js': renamed },
      ),
    ).toEqual({
      files: ['core.js: body', 'new.js: renamed'],
      base: [
        'file old.js -> file core.js (file core.js)',
        'file user.js -> file old.js -> file core.js (file core.js)',
      ],
      head: [
        'file new.js -> file core.js (file core.js)',
        'file user.js -> file new.js -> file core.js (file core.js)',
      ],
    });
  });

  it.each([
    ['was also edited outside any entity', core(2), 'new.js: body renamed'],
    ['also has a syntax error', core(1, 'return 1 + ;'), 'new.js: renamed [syntax-error]'],
  ])('spreads when it %s', async (_case, text, reported) => {
    expect(
      await impactOf({ 'old.js': core(1), ...user }, { 'old.js': null, 'new.js': text }),
    ).toEqual({
      files: [reported],
      base: ['file user.js -> file old.js (file old.js)'],
      head: ['file user.js -> file new.js (file new.js)'],
    });
  });
});

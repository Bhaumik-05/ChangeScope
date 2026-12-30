import { describe, expect, it } from 'vitest';
import {
  analyzeImpact,
  compareRevisions,
  type ImpactInput,
  type ImpactLimits,
} from '../../src/index.ts';
import { compareFiles, lines } from '../change/helpers.ts';
import { createRepo } from '../helpers/git-repo.ts';
import {
  type Order,
  reorderDiff,
  reorderRevision,
  reversed,
  shuffledBy,
} from '../helpers/reorder.ts';
import { analyze, linked, rowsIn } from './helpers.ts';

// F07 T10: AC21. The rows are worked out by hand from the sample. That every impact passes
// `ImpactSchema` is checked by `analyze`, here and in the other tests of this folder.

/** The input with every list in another order, also those inside its items. */
const reordered = (input: ImpactInput, ofBase: Order, ofHead: Order): ImpactInput => ({
  base: reorderRevision(input.base, ofBase),
  head: reorderRevision(input.head, ofHead),
  diff: reorderDiff(input.diff, ofHead),
  changes: {
    changedEntities: ofHead(input.changes.changedEntities).map((each) => ({
      ...each,
      detailKinds: ofHead(each.detailKinds),
    })),
    limitations: ofHead(input.changes.limitations),
  },
});

const same: Order = (items) => [...items];
const orders: [string, Order, Order][] = [
  ['both reversed', reversed, reversed],
  ['base reversed', reversed, same],
  ['head reversed', same, reversed],
  ...[1, 7, 99].map((seed): [string, Order, Order] => [
    `seed ${seed}`,
    shuffledBy(seed),
    shuffledBy(seed + 1),
  ]),
];

function expectSameBytes(input: ImpactInput, limits?: Partial<ImpactLimits>) {
  const want = JSON.stringify(analyzeImpact(input, limits));
  for (const [name, ofBase, ofHead] of orders) {
    const result = analyzeImpact(reordered(input, ofBase, ofHead), limits);
    expect(JSON.stringify(result), name).toBe(want);
  }
}

const marker = 'ONLY_IN_SOURCE';

/**
 * Two changed functions with a shared caller that calls one of them twice, two functions of one
 * name, a renamed file and a changed method whose callers cannot be followed. The marker is in the
 * changed and in the affected entities.
 */
const compareAll = () => {
  const core = (value: number) =>
    lines(
      `export function one() { return '${marker} ${value}'; }`,
      `export function two() { return ${value}; } // ${marker}`,
    );
  const cart = (value: number) =>
    lines('export class Cart {', `  save() { return '${marker} ${value}'; }`, '}');
  const imported = "import { one, two } from './core.js';";
  const page = lines(
    "import { top } from '../top.js';",
    `export function page() { return top('${marker}'); }`,
  );
  return compareFiles(
    {
      'core.js': core(1),
      'cart.js': cart(1),
      'call.js': `export function call(x) { x.save('${marker}'); }\n`,
      'dup.js': lines(
        imported,
        'function dup() { return one(); }',
        'function dup() { return two(); }',
      ),
      'user.js': lines(
        imported,
        `export function user(x, y = '${marker}') {`,
        `  one('${marker}'); two(); one();`,
        '  x.save();',
        '}',
      ),
      'top.js': lines(
        "import { user } from './user.js';",
        `export function top() { return user('${marker}'); }`,
      ),
      'old/page.js': page,
    },
    {
      'core.js': core(2),
      'cart.js': cart(2),
      // The first `dup` is deleted, and the second takes over its key.
      'dup.js': lines(imported, 'function dup() { return two(); }'),
      'old/page.js': null,
      'new/page.js': page,
    },
  );
};

describe('the inputs in another order (AC21)', { timeout: 60_000 }, () => {
  it('give the same bytes for a real comparison, and no source text', async () => {
    const input = await compareAll();
    const { impacts, affected, limitations } = analyze(input);

    const user = 'user.js:user -> core.js:one (core.js:one, core.js:two)';
    const top = `top.js:top -> ${user}`;
    expect(rowsIn('base', impacts)).toEqual([
      'dup.js:dup -> core.js:one (core.js:one)',
      'dup.js:dup#2 -> core.js:two (core.js:two)',
      user,
      top,
      `old/page.js:page -> ${top}`,
    ]);
    expect(rowsIn('head', impacts)).toEqual([
      'dup.js:dup -> core.js:two (core.js:two)',
      user,
      top,
      `new/page.js:page -> ${top}`,
    ]);
    expect(affected.map(({ key }) => key)).toEqual([
      '.|dup.js|function|dup',
      '.|dup.js|function|dup',
      '.|new/page.js|function|page',
      '.|top.js|function|top',
      '.|user.js|function|user',
    ]);
    expect(limitations.map(({ message }) => message)).toEqual([
      'Callers of Cart.save in base that could not be followed: 2.',
      'Callers of Cart.save in head that could not be followed: 2.',
    ]);

    expectSameBytes(input);
    expectSameBytes(input, { maxDepth: 2 });
    expectSameBytes(input, { maxEntities: 2 });

    // The index holds the marker, in the call that could not be followed. The result does not.
    expect(JSON.stringify(input.head.index)).toContain(marker);
    expect(JSON.stringify({ impacts, affected, limitations })).not.toContain(marker);
  });

  it('give the same bytes where several paths are equally good', () => {
    const input = linked(
      [
        'a -> s',
        'b -> s',
        'c ~> t',
        'user -> a',
        'user ~> a REFERENCES',
        'user -> b',
        'user -> c',
        's -> user',
        't -> s',
      ],
      ['s', 't'],
    );

    const row = 'user -> a -> s (s, t)';
    expect(rowsIn('base', analyze(input).impacts)).toContain(row);
    expectSameBytes(input);
  });
});

it('gives empty lists when base equals head (AC21)', { timeout: 60_000 }, async () => {
  const repo = createRepo();
  try {
    const sha = repo.commit('main', {
      'core.js': 'export function core() { return 1; }\n',
      'user.js': lines("import { core } from './core.js';", 'export const user = () => core();'),
    });
    const input = await compareRevisions(repo.path, sha, sha);

    expect(input.head.index.dependencies).not.toEqual([]);
    expect(analyze(input)).toEqual({ impacts: [], affected: [], limitations: [] });
  } finally {
    repo.remove();
  }
});

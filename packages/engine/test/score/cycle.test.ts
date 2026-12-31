import { describe, expect, it } from 'vitest';
import type { ImpactInput } from '../../src/index.ts';
import { entitiesInCycles } from '../../src/score/cycle.ts';
import { compareFiles, lines } from '../change/helpers.ts';
import { randomFrom } from '../helpers/random.ts';
import { linked } from '../impact/helpers.ts';
import { reportOfInput } from '../report/helpers.ts';
import { pointsByCode, score } from './helpers.ts';

// F08 T7: whether a changed entity is part of a dependency cycle (decision 0006).

const cycleOf = (input: ImpactInput) => score(input).factors.DEPENDENCY_CYCLE;

const IN_CYCLE = [1, 10];
const NOT_IN_CYCLE = [0, 0];

describe('a changed entity is in a cycle (AC10)', () => {
  const pair = ['a -> b', 'b -> a'];
  const cases: [string, ImpactInput][] = [
    ['of two functions that call each other', linked(pair, ['a'])],
    ['of three with an inferred link', linked(['a -> b', 'b ~> c', 'c -> a'], ['b'])],
    ['that exists in base only', linked(pair, ['a'], ['a -> b'])],
    ['that exists in head only', linked(['a -> b'], ['a'], pair)],
  ];

  it.each(cases)('%s', (_name, input) => {
    expect(cycleOf(input)).toEqual(IN_CYCLE);
  });
});

describe('a changed entity is not in a cycle (AC11)', () => {
  const cases: [string, ImpactInput][] = [
    ['when it only calls itself', linked(['a -> a', 'user -> a'], ['a'])],
    ['when it calls into one', linked(['a -> b', 'b -> c', 'c -> b'], ['a'])],
    ['when only a test file closes it', linked(['a -> testB', 'testB -> a'], ['a'])],
    ['when base and head have one half each', linked(['a -> b'], ['a'], ['b -> a'])],
  ];

  it.each(cases)('%s', (_name, input) => {
    expect(cycleOf(input)).toEqual(NOT_IN_CYCLE);
  });

  it('when it is a file that was only renamed', { timeout: 60_000 }, async () => {
    // `./m` finds both names, so the other file of the cycle stays as it is.
    const m = lines("import './other.js';", 'console.log("m");');
    const input = await compareFiles(
      { 'm.js': m, 'other.js': lines("import './m';", 'console.log("other");') },
      { 'm.js': null, 'm.jsx': m },
    );

    expect(input.changes.changedEntities).toMatchObject([{ detailKinds: ['renamed'] }]);
    for (const [{ index }, path] of [
      [input.base, 'm.js'],
      [input.head, 'm.jsx'],
    ] as const) {
      const file = index.entities.find((entity) => entity.path === path);
      expect(entitiesInCycles(index)).toContain(file?.id);
    }
    expect(cycleOf(input)).toEqual(NOT_IN_CYCLE);
  });
});

it('makes the report of a chain of 20,000 that ends where it starts (AC12)', {
  timeout: 30_000,
}, () => {
  const count = 20_000;
  const ring = Array.from({ length: count }, (_, i) => `n${i} -> n${(i + 1) % count}`);
  const report = reportOfInput(linked(ring, ['n0']));

  expect(pointsByCode(report.scoreFactors).DEPENDENCY_CYCLE).toEqual(IN_CYCLE);
});

/** The names that reach another one which reaches them, from every pair that is connected. */
function inCyclesByPairs(names: readonly string[], links: readonly [string, string][]): string[] {
  const reaches = new Set(
    links.filter(([from]) => !from.startsWith('test')).map((link) => link.join()),
  );
  for (const via of names) {
    for (const from of names) {
      for (const to of names) {
        if (reaches.has(`${from},${via}`) && reaches.has(`${via},${to}`)) {
          reaches.add(`${from},${to}`);
        }
      }
    }
  }
  return names.filter((name) =>
    names.some((o) => o !== name && reaches.has(`${name},${o}`) && reaches.has(`${o},${name}`)),
  );
}

it('agrees with a check of every pair on 2,000 random graphs (AC10, AC11)', () => {
  const random = randomFrom(11);
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)] as T;
  const seen = { all: 0, some: 0, none: 0 };

  for (let round = 0; round < 2000; round += 1) {
    const size = 2 + Math.floor(random() * 8);
    const names = [...'abcdefghi'].slice(0, size).map((n) => (random() < 0.1 ? `test-${n}` : n));
    const links = Array.from({ length: Math.floor(random() * size * 3) }, (): [string, string] => [
      pick(names),
      pick(names),
    ]);
    const text = links.map(([from, to]) => `${from} ${random() < 0.3 ? '~>' : '->'} ${to}`);
    const { index } = linked(text, names).base;

    const expected = inCyclesByPairs(names, links);
    const found = [...entitiesInCycles(index)].map((id) => id.slice(index.commitSha.length + 1));
    expect(found.sort(), text.join('; ')).toEqual(expected.sort());
    seen[expected.length === 0 ? 'none' : expected.length === size ? 'all' : 'some'] += 1;
  }

  // The graphs are of every sort, so the check says something.
  for (const rounds of Object.values(seen)) expect(rounds).toBeGreaterThan(50);
});

import type { Layer } from '@cs/contracts';
import { describe, expect, it } from 'vitest';
import { assembleIndex, type ImpactInput } from '../../src/index.ts';
import { BASE_SHA, HEAD_SHA, stagesFromExpected } from '../helpers/from-expected.ts';
import { comparisonOf, linked } from '../impact/helpers.ts';
import { score } from './helpers.ts';

// F08 T3: the eight factors and both scores (AC1, AC3). Every expected number is worked out by hand
// from the tables of the spec.

it('gives the scores of the hand-written mern-orders (AC1)', () => {
  const schema = 'server|server/src/models/order.ts|schema|OrderSchema';
  const input = comparisonOf(
    assembleIndex(stagesFromExpected('base')),
    assembleIndex(stagesFromExpected('head')),
    [
      {
        key: schema,
        changeKind: 'modified',
        detailKinds: ['schema'],
        baseId: `${BASE_SHA}:${schema}`,
        headId: `${HEAD_SHA}:${schema}`,
      },
    ],
  );
  const factor = (score: string, code: string, numbers: [number, number, number]) => {
    const [value, contribution, maximum] = numbers;
    return { score, code, value, contribution, maximum };
  };

  const { structuralImpactScore, heuristicRiskScore, scoreFactors } = score(input);

  expect(scoreFactors).toEqual([
    factor('structural-impact', 'AFFECTED_ENTITIES', [7, 4.9, 35]),
    factor('structural-impact', 'DIRECT_DEPENDENTS', [1, 1.25, 25]),
    factor('structural-impact', 'IMPACT_DISTANCE', [7, 20, 20]),
    factor('structural-impact', 'LAYERS_REACHED', [2, 13.33, 20]),
    factor('heuristic-risk', 'STRUCTURAL_IMPACT', [39.48, 19.74, 50]),
    factor('heuristic-risk', 'CHANGED_INTERFACES', [1, 4, 20]),
    factor('heuristic-risk', 'ADDED_COMPLEXITY', [0, 0, 20]),
    factor('heuristic-risk', 'DEPENDENCY_CYCLE', [0, 0, 10]),
  ]);
  expect(structuralImpactScore).toBe(39.48);
  expect(heuristicRiskScore).toBe(23.74);
});

interface Shape {
  /** How many entities use the changed `s` directly: `n1`, `n2` and so on. */
  direct: number;
  /** The distance of the last one in a chain that starts with `n1`. */
  distance: number;
  /** How many are affected in all. What `direct` and `distance` leave over uses `n1`. */
  affected: number;
  /** The layers of `s`, of `n1` and of all others. */
  layers: [Layer, Layer, Layer];
  /** How many entities have a changed signature: `s` and others that nothing uses. */
  interfaces: number;
  /** The complexity added to `s`. */
  complexity: number;
  /** Whether `s` uses `n1` too. */
  cycle: boolean;
}

/** A comparison whose measured values are those of its shape. */
function shaped(shape: Partial<Shape>): ImpactInput {
  const { direct = 1, distance = 1, interfaces = 0, complexity = 0, cycle = false } = shape;
  const { affected = direct + distance - 1, layers = ['server', 'server', 'server'] } = shape;
  const count = (length: number) => Array.from({ length }, (_, i) => i + 1);
  const links = [
    ...count(direct).map((i) => `n${i} -> s`),
    ...count(distance - 1).map((i) => `d${i + 1} -> ${i === 1 ? 'n1' : `d${i}`}`),
    ...count(affected - direct - (distance - 1)).map((i) => `m${i} -> n1`),
    ...(cycle ? ['s -> n1'] : []),
  ];
  const input = linked(links, ['s', ...count(interfaces - 1).map((i) => `t${i}`)]);
  const [ofChanged, ofFirst, ofOthers] = layers;
  for (const { index } of [input.base, input.head]) {
    for (const entity of index.entities) {
      entity.layer = entity.name === 's' ? ofChanged : entity.name === 'n1' ? ofFirst : ofOthers;
    }
  }
  for (const each of input.changes.changedEntities) {
    if (interfaces > 0) each.detailKinds = ['signature'];
    if (each.key === 's') each.complexityChange = complexity;
  }
  return input;
}

describe('a contribution (AC3)', () => {
  it.each<[string, Partial<Shape>, number, number]>([
    ['AFFECTED_ENTITIES', { affected: 25, distance: 2 }, 25, 17.5],
    ['AFFECTED_ENTITIES', { affected: 49, distance: 2 }, 49, 34.3],
    ['AFFECTED_ENTITIES', { affected: 50, distance: 2 }, 50, 35],
    ['AFFECTED_ENTITIES', { affected: 51, distance: 2 }, 51, 35],
    ['AFFECTED_ENTITIES', { affected: 80, distance: 2 }, 80, 35],
    ['DIRECT_DEPENDENTS', { direct: 10 }, 10, 12.5],
    ['DIRECT_DEPENDENTS', { direct: 19 }, 19, 23.75],
    ['DIRECT_DEPENDENTS', { direct: 20 }, 20, 25],
    ['DIRECT_DEPENDENTS', { direct: 21 }, 21, 25],
    ['IMPACT_DISTANCE', { distance: 1 }, 1, 3.33],
    ['IMPACT_DISTANCE', { distance: 5 }, 5, 16.67],
    ['IMPACT_DISTANCE', { distance: 6 }, 6, 20],
    ['IMPACT_DISTANCE', { distance: 7 }, 7, 20],
    ['LAYERS_REACHED', { direct: 2 }, 1, 6.67],
    ['LAYERS_REACHED', { direct: 2, layers: ['client', 'server', 'server'] }, 2, 13.33],
    ['LAYERS_REACHED', { direct: 2, layers: ['shared', 'client', 'server'] }, 3, 20],
    ['CHANGED_INTERFACES', { interfaces: 1 }, 1, 4],
    ['CHANGED_INTERFACES', { interfaces: 4 }, 4, 16],
    ['CHANGED_INTERFACES', { interfaces: 5 }, 5, 20],
    ['CHANGED_INTERFACES', { interfaces: 6 }, 6, 20],
    ['ADDED_COMPLEXITY', { complexity: 1 }, 1, 2],
    ['ADDED_COMPLEXITY', { complexity: 9 }, 9, 18],
    ['ADDED_COMPLEXITY', { complexity: 10 }, 10, 20],
    ['ADDED_COMPLEXITY', { complexity: 11 }, 11, 20],
    ['DEPENDENCY_CYCLE', { cycle: false }, 0, 0],
    ['DEPENDENCY_CYCLE', { cycle: true }, 1, 10],
  ])('of %s for %j has the value %s and gives %s', (code, shape, value, contribution) => {
    expect(score(shaped(shape)).factors[code]).toEqual([value, contribution]);
  });

  it('is rounded with halves up', () => {
    // 4 affected (2.80), 1 direct (1.25), distance 4 (13.33) and 1 layer (6.67); half is 12.025.
    const { structuralImpactScore, factors } = score(shaped({ distance: 4 }));

    expect(structuralImpactScore).toBe(24.05);
    expect(factors.STRUCTURAL_IMPACT).toEqual([24.05, 12.03]);
  });
});

describe('both scores (AC3)', () => {
  const layers: Shape['layers'] = ['shared', 'client', 'server'];

  it.each<[string, Shape]>([
    [
      'at',
      { direct: 20, distance: 6, affected: 50, layers, interfaces: 5, complexity: 10, cycle: true },
    ],
    [
      'above',
      { direct: 30, distance: 9, affected: 90, layers, interfaces: 8, complexity: 40, cycle: true },
    ],
  ])('are exactly 100 with every factor %s its divisor', (_name, shape) => {
    const { structuralImpactScore, heuristicRiskScore, factors } = score(shaped(shape));

    expect(structuralImpactScore).toBe(100);
    expect(heuristicRiskScore).toBe(100);
    expect(factors.STRUCTURAL_IMPACT).toEqual([100, 50]);
  });
});

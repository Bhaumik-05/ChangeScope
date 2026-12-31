import type { Impact } from '@cs/contracts';
import { describe, expect, it } from 'vitest';
import type { ImpactInput, ImpactLimits } from '../../src/index.ts';
import { analyze, linked } from './helpers.ts';

// F07 T6: the depth and entity limits, `truncated` and their limitations (AC15, AC16, AC17). Each
// limitation has its revision (F08 AC17). Every expected result is worked out by hand from the links
// of its test.

const nameOf = (id: string) => id.slice(41);
const revisions = ['base', 'head'] as const;

/** `d01 -> s`, `d02 -> d01` and so on: `length` entities, each at the distance in its name. */
const chain = (length: number) =>
  Array.from({ length }, (_, i) => `${step(i + 1)} -> ${i === 0 ? 's' : step(i)}`);
const step = (distance: number) => `d${String(distance).padStart(2, '0')}`;

/** Links to `target` from `count` entities, whose names are in the order of their numbers. */
const manyUsing = (target: string, count: number) =>
  Array.from({ length: count }, (_, i) => `${numbered(i + 1)} -> ${target}`);
const numbered = (i: number) => `n${String(i).padStart(4, '0')}`;

const depthLimit = (revision: string, limit = 10) => ({
  code: 'IMPACT_DEPTH_LIMIT',
  message: `Impact in ${revision} is cut at the depth limit of ${limit}.`,
  revisions: [revision],
});
const entityLimit = (revision: string, limit = 5000) => ({
  code: 'IMPACT_ENTITY_LIMIT',
  message: `Impact in ${revision} is cut at the limit of ${limit} entities.`,
  revisions: [revision],
});

/** The names of the impacts of one revision, in order, and of those that are truncated. */
function namesIn(revision: Impact['revision'], impacts: readonly Impact[]) {
  const own = impacts.filter((impact) => impact.revision === revision);
  return {
    kept: own.map(({ entityId }) => nameOf(entityId)),
    truncated: own.filter((impact) => impact.truncated).map(({ entityId }) => nameOf(entityId)),
  };
}

/** What holds in both revisions, which have the same links. */
function cut(input: ImpactInput, limits?: Partial<ImpactLimits>) {
  const { impacts, limitations } = analyze(input, limits);
  const base = namesIn('base', impacts);
  expect(namesIn('head', impacts)).toEqual(base);
  return { ...base, limitations };
}

describe('the depth limit', () => {
  const ten = chain(10).map((_, i) => step(i + 1));

  it('keeps distance 10 and marks only what the next one depends on (AC15)', () => {
    expect(cut(linked(chain(11), ['s']))).toEqual({
      kept: ten,
      truncated: ['d10'],
      limitations: revisions.map((revision) => depthLimit(revision)),
    });
  });

  it('gives the limitation only for the revision that has the chain (AC15)', () => {
    const { impacts, limitations } = analyze(linked(chain(11), ['s'], chain(10)));

    expect(namesIn('base', impacts)).toEqual({ kept: ten, truncated: ['d10'] });
    expect(namesIn('head', impacts)).toEqual({ kept: ten, truncated: [] });
    expect(limitations).toEqual([depthLimit('base')]);
  });

  it.each([
    ['nothing', []],
    ['a test file', ['test-user -> d10']],
    ['an entity that is an impact at a smaller distance', ['d03 -> d10']],
    ['the changed entity itself', ['s -> d10']],
  ])('is not reached when distance 10 is used by %s (AC16)', (_name, more) => {
    expect(cut(linked([...chain(10), ...more], ['s']))).toEqual({
      kept: ten,
      truncated: [],
      limitations: [],
    });
  });

  it('marks what a changed entity depends on when that impact is left out', () => {
    // `other` is changed too, and depends on `s` over three links.
    const links = ['a -> s', 'b -> a', 'other -> b'];

    expect(cut(linked(links, ['s', 'other']), { maxDepth: 2 })).toEqual({
      kept: ['a', 'b'],
      truncated: ['b'],
      limitations: revisions.map((revision) => depthLimit(revision, 2)),
    });
  });
});

describe('the entity limit (AC17)', { timeout: 60_000 }, () => {
  it('leaves out the largest IDs of the distance where it falls, in any input order', () => {
    const links = ['near -> s', ...manyUsing('near', 5001)];
    const { kept, truncated, limitations } = cut(linked(links, ['s']));

    expect(kept).toEqual(['near', ...Array.from({ length: 4999 }, (_, i) => numbered(i + 1))]);
    expect(truncated).toEqual(['near']);
    expect(limitations).toEqual(revisions.map((revision) => entityLimit(revision)));
    expect(JSON.stringify(analyze(linked(links.toReversed(), ['s'])))).toBe(
      JSON.stringify(analyze(linked(links, ['s']))),
    );
  });

  it('is given when only direct dependents are left out, which marks none', () => {
    const { kept, truncated, limitations } = cut(linked(manyUsing('s', 5001), ['s']));

    expect(kept).toEqual(Array.from({ length: 5000 }, (_, i) => numbered(i + 1)));
    expect(truncated).toEqual([]);
    expect(limitations).toEqual(revisions.map((revision) => entityLimit(revision)));
  });

  it('is not given for exactly 5,000', () => {
    const { kept, truncated, limitations } = cut(linked(manyUsing('s', 5000), ['s']));

    expect(kept).toHaveLength(5000);
    expect(truncated).toEqual([]);
    expect(limitations).toEqual([]);
  });

  it('is the only one given when it is reached before the depth limit', () => {
    expect(cut(linked(chain(5), ['s']), { maxDepth: 3, maxEntities: 2 })).toEqual({
      kept: ['d01', 'd02'],
      truncated: ['d02'],
      limitations: revisions.map((revision) => entityLimit(revision, 2)),
    });
  });

  it('gives the depth limit when the entities up to it just fit', () => {
    expect(cut(linked(chain(5), ['s']), { maxDepth: 3, maxEntities: 3 })).toEqual({
      kept: ['d01', 'd02', 'd03'],
      truncated: ['d03'],
      limitations: revisions.map((revision) => depthLimit(revision, 3)),
    });
  });
});

describe('limits set by the caller', () => {
  it('may be above the default', () => {
    expect(cut(linked(chain(12), ['s']), { maxDepth: 12 })).toMatchObject({
      kept: chain(12).map((_, i) => step(i + 1)),
      limitations: [],
    });
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])('cannot be %s', (value) => {
    for (const limits of [{ maxDepth: value }, { maxEntities: value }]) {
      expect(() => analyze(linked(chain(1), ['s']), limits)).toThrowError(
        expect.objectContaining({ code: 'INVALID_LIMIT' }),
      );
    }
  });
});

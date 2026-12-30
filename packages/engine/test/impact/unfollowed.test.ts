import type { RepositoryIndex, UnresolvedReference } from '@cs/contracts';
import { describe, expect, it } from 'vitest';
import type { ImpactInput } from '../../src/index.ts';
import { compareFiles, lines } from '../change/helpers.ts';
import { analyze, entityOf, linked, rowsIn } from './helpers.ts';

// F07 T7: callers that could not be followed (AC9). Every expected result is worked out by hand
// from the sample or the links of its test.

const revisions = ['base', 'head'] as const;

/** Adds references without a proven target, written as `caller ? candidate other`, and their callers. */
function withReferences(
  input: ImpactInput,
  inBase: readonly string[],
  inHead = inBase,
): ImpactInput {
  const added = (index: RepositoryIndex, references: readonly string[]): RepositoryIndex => ({
    ...index,
    entities: [
      ...new Map(
        [
          ...references.map((each) => entityOf(index.commitSha, each.split(' ')[0] ?? '')),
          ...index.entities,
        ].map((entity) => [entity.id, entity]),
      ).values(),
    ],
    unresolvedReferences: references.map((reference, i): UnresolvedReference => {
      const [source, , ...candidates] = reference.split(' ');
      return {
        sourceId: `${index.commitSha}:${source}`,
        expression: { text: 'x.y()', truncated: false },
        reason: 'ambiguous',
        range: { startLine: i + 1, startColumn: 1, endLine: i + 1, endColumn: 6 },
        candidateTargetIds: candidates.map((name) => `${index.commitSha}:${name}`),
      };
    }),
  });
  return {
    ...input,
    base: { ...input.base, index: added(input.base.index, inBase) },
    head: { ...input.head, index: added(input.head.index, inHead) },
  };
}

/** The limitation for an entity of the hand-written graphs. */
const notFollowed = (name: string, revision: string, count: number) => ({
  code: 'POSSIBLE_DEPENDENTS_NOT_FOLLOWED',
  message: `Callers of ${name} in ${revision} that could not be followed: ${count}.`,
  path: `${name}.js`,
  range: { startLine: 1, startColumn: 1, endLine: 1, endColumn: 9 },
});

describe('callers of a method through a value of unknown type', { timeout: 60_000 }, () => {
  const cart = (value: number) =>
    lines(
      `export function total() { return ${value}; }`,
      'export class Cart {',
      `  save() { return ${value}; }`,
      '  flush() { return total(); }',
      '}',
    );
  const testFile = 'export function check(x) { x.save(); }\n';

  it('are counted for the changed and the affected method, and are no impact (AC9)', async () => {
    const { impacts, limitations } = analyze(
      await compareFiles(
        {
          'cart.js': cart(1),
          'callers.js': lines(
            'export function one(x) { x.save(); }',
            'export function two(x) { x.save(); x.save(); }',
            'export function three(x) { x.flush(); }',
          ),
          'cart.test.js': testFile,
        },
        { 'cart.js': cart(2) },
      ),
    );

    for (const revision of revisions) {
      expect(rowsIn(revision, impacts)).toEqual([
        'cart.js:Cart.flush -> cart.js:total (cart.js:total)',
      ]);
    }
    const expected = (name: string, count: number, line: number, endColumn: number) =>
      revisions.map((revision) => ({
        code: 'POSSIBLE_DEPENDENTS_NOT_FOLLOWED',
        message: `Callers of ${name} in ${revision} that could not be followed: ${count}.`,
        path: 'cart.js',
        range: { startLine: line, startColumn: 3, endLine: line, endColumn },
      }));
    expect(limitations).toEqual([
      ...expected('Cart.save', 2, 3, 23),
      ...expected('Cart.flush', 1, 4, 30),
    ]);
  });

  it('give no limitation when all are in test files (AC9)', async () => {
    const input = await compareFiles(
      { 'cart.js': cart(1), 'cart.test.js': testFile },
      { 'cart.js': cart(2) },
    );

    expect(input.head.index.unresolvedReferences).toHaveLength(1);
    expect(analyze(input).limitations).toEqual([]);
  });
});

describe('references written by hand', () => {
  it('give no impact for a request with two candidate endpoints (AC9)', () => {
    const input = withReferences(linked(['app -> other'], ['endpoint']), [
      'placeOrder ? endpoint other',
    ]);

    expect(analyze(input)).toEqual({
      impacts: [],
      affected: [],
      limitations: revisions.map((revision) => notFollowed('endpoint', revision, 1)),
    });
  });

  it('do not count the entity itself, but count a caller that is an impact already', () => {
    const links = ['user -> s'];

    expect(analyze(withReferences(linked(links, ['s']), ['s ? s'])).limitations).toEqual([]);
    expect(
      analyze(withReferences(linked(links, ['s']), ['s ? s', 'user ? s'])).limitations,
    ).toEqual(revisions.map((revision) => notFollowed('s', revision, 1)));
  });

  it('count only in the revision that has them', () => {
    const input = withReferences(linked(['user -> s'], ['s']), [], ['a ? user', 'b ? user']);

    expect(analyze(input).limitations).toEqual([notFollowed('user', 'head', 2)]);
  });

  it('are not reported for an entity that a limit left out', () => {
    const input = withReferences(linked(['a -> s', 'b -> a'], ['s']), ['x ? a', 'x ? b']);

    expect(analyze(input, { maxDepth: 1 }).limitations).toEqual([
      ...revisions.map((revision) => ({
        code: 'IMPACT_DEPTH_LIMIT',
        message: `Impact in ${revision} is cut at the depth limit of 1.`,
      })),
      ...revisions.map((revision) => notFollowed('a', revision, 1)),
    ]);
  });

  it('are not reported for a file that was only renamed, which is no start', () => {
    const input = withReferences(linked([], ['s']), ['x ? s']);
    const changedEntities = input.changes.changedEntities.map((each) => ({
      ...each,
      detailKinds: ['renamed' as const],
    }));

    expect(
      analyze({ ...input, changes: { ...input.changes, changedEntities } }).limitations,
    ).toEqual([]);
  });

  it('are reported for a file that was only renamed when another change affects it', () => {
    const input = withReferences(linked(['moved -> s'], ['moved', 's']), ['x ? moved']);
    const changedEntities = input.changes.changedEntities.map((each) =>
      each.key === 'moved' ? { ...each, detailKinds: ['renamed' as const] } : each,
    );
    const { impacts, limitations } = analyze({
      ...input,
      changes: { ...input.changes, changedEntities },
    });

    for (const revision of revisions) {
      expect(rowsIn(revision, impacts)).toEqual(['moved -> s (s)']);
    }
    expect(limitations).toEqual(revisions.map((revision) => notFollowed('moved', revision, 1)));
  });
});

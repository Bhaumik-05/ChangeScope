import { type Dependency, type Limitation, RepositoryIndexSchema } from '@cs/contracts';
import { describe, expect, it } from 'vitest';
import { assembleIndex } from '../src/pipelines/assemble-index.ts';
import type { StageResults } from '../src/pipelines/stages.ts';
import { ENGINE_VERSION } from '../src/version.ts';
import {
  BASE_SHA,
  HEAD_SHA,
  type Revision,
  readExpected,
  stagesFromExpected,
} from './helpers/from-expected.ts';

// F05 T1, AC5 (index part): assembling valid stage results, sorted and byte-identical.

const expected = readExpected();

const range = (startLine: number, startColumn = 1) => ({
  startLine,
  startColumn,
  endLine: startLine,
  endColumn: startColumn + 3,
});
const text = (value: string) => ({ text: value, truncated: false });
const idOf = (sha: string, tail: string) => `${sha}:${tail}`;

/** A small deterministic shuffle, so a failing order can be repeated. */
function shuffled<T>(items: readonly T[], seed: number): T[] {
  const copy = [...items];
  let state = seed;
  for (let i = copy.length - 1; i > 0; i -= 1) {
    state = (state * 1103515245 + 12345) % 2147483648;
    const j = state % (i + 1);
    [copy[i], copy[j]] = [copy[j] as T, copy[i] as T];
  }
  return copy;
}

function shuffleAll(stages: StageResults, seed: number): StageResults {
  const limitations = (list: Limitation[]) => shuffled(list, seed + 1);
  return {
    snapshot: {
      ...stages.snapshot,
      files: shuffled(stages.snapshot.files, seed),
      parsable: shuffled(stages.snapshot.parsable, seed + 2),
      limitations: limitations(stages.snapshot.limitations),
    },
    parse: {
      ...stages.parse,
      entities: shuffled(stages.parse.entities, seed + 3),
      limitations: limitations(stages.parse.limitations),
    },
    resolvers: shuffled(
      stages.resolvers.map((r) => ({
        ...r,
        entities: r.entities && shuffled(r.entities, seed + 4),
        dependencies: shuffled(r.dependencies, seed + 5).map((d) => ({
          ...d,
          evidence: shuffled(d.evidence, seed + 6),
        })),
        unresolvedReferences: shuffled(r.unresolvedReferences, seed + 7).map((u) => ({
          ...u,
          candidateTargetIds: shuffled(u.candidateTargetIds, seed + 8),
        })),
        limitations: limitations(r.limitations),
      })),
      seed + 9,
    ),
  };
}

/** The hand-written base data plus what the plain data lacks: evidence, unresolved references,
 * limitations, a second resolver that adds an entity, and external calls. */
function richStages(revision: Revision): StageResults {
  const stages = stagesFromExpected(revision);
  const sha = revision === 'base' ? BASE_SHA : HEAD_SHA;
  const [first] = stages.resolvers;
  const dependencies = (first?.dependencies ?? []).map(
    (d, i): Dependency => (i === 0 ? { ...d, evidence: [range(9), range(2, 5), range(2, 1)] } : d),
  );
  const orderModel = stages.parse.entities.find((e) => e.kind === 'model');
  if (orderModel === undefined) throw new Error('The hand-written data has no model.');
  const checkout = idOf(sha, 'client|client/src/Checkout.tsx|component|Checkout');
  const placeOrder = idOf(sha, 'client|client/src/api.ts|function|placeOrder');
  const orderSchema = idOf(sha, 'server|server/src/models/order.ts|schema|OrderSchema');
  const same = (code: string, message: string, extra: Partial<Limitation> = {}): Limitation => ({
    code,
    message,
    ...extra,
  });
  return {
    snapshot: {
      ...stages.snapshot,
      limitations: [same('INLINE_CODE_NOT_ANALYZED', 'inline'), same('X', '\u{1F600}')],
    },
    parse: {
      ...stages.parse,
      entities: stages.parse.entities.filter((e) => e.id !== orderModel.id),
      limitations: [
        same('INLINE_CODE_NOT_ANALYZED', 'inline'),
        same('PARSE_ERROR', 'b', { path: 'client/src/a.ts', range: range(2) }),
      ],
    },
    resolvers: [
      { ...(first as NonNullable<typeof first>), dependencies, externalCallCount: 2 },
      {
        entities: [orderModel],
        dependencies: [],
        unresolvedReferences: [
          {
            sourceId: placeOrder,
            expression: text('save(x)'),
            reason: 'ambiguous',
            range: range(7),
            candidateTargetIds: [orderSchema, checkout],
          },
          {
            sourceId: checkout,
            expression: text('b()'),
            reason: 'ambiguous',
            range: range(3),
            candidateTargetIds: [placeOrder, orderSchema],
          },
          {
            sourceId: checkout,
            expression: text('a()'),
            reason: 'ambiguous',
            range: range(3),
            candidateTargetIds: [placeOrder],
          },
        ],
        externalCallCount: 3,
        limitations: [
          same('X', '\uFF5E'),
          same('PARSE_ERROR', 'a', { path: 'client/src/a.ts', range: range(1) }),
        ],
      },
    ],
  };
}

const keyRows = (revision: Revision) => {
  const index = assembleIndex(stagesFromExpected(revision));
  const sha = revision === 'base' ? BASE_SHA : HEAD_SHA;
  const strip = (id: string) => id.slice(`${sha}:`.length);
  return {
    index,
    keys: index.entities.map((e) => e.key),
    rows: index.dependencies.map((d) => ({
      source: strip(d.sourceId),
      target: strip(d.targetId),
      type: d.type,
      status: d.status,
    })),
  };
};

const byRow = (a: { source: string; target: string; type: string }, b: typeof a) =>
  `${a.source}|${a.type}|${a.target}`.localeCompare(`${b.source}|${b.type}|${b.target}`);

describe('assembleIndex with valid stage results', () => {
  for (const revision of ['base', 'head'] as const) {
    it(`gives the ${revision} entity keys and dependency rows of expected.json`, () => {
      const { index, keys, rows } = keyRows(revision);
      const want = expected[revision];
      expect(index.entities).toHaveLength(30);
      expect(index.dependencies).toHaveLength(26);
      expect([...keys].sort()).toEqual([...want.entities].sort());
      expect([...rows].sort(byRow)).toEqual([...want.dependencies].sort(byRow));
      expect(index.unresolvedReferences).toEqual([]);
      expect(index.diagnostics).toEqual([]);
      expect(index.externalCallCount).toBe(0);
    });
  }

  it('passes RepositoryIndexSchema and carries the commit SHA and engine version', () => {
    const { index } = keyRows('base');
    expect(RepositoryIndexSchema.safeParse(index).success).toBe(true);
    expect(index.commitSha).toBe(BASE_SHA);
    expect(index.engineVersion).toBe(ENGINE_VERSION);
    expect(index.files.map((f) => f.path)).toEqual(
      [...index.files.map((f) => f.path)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    );
    expect(index.files.length).toBeGreaterThan(0);
  });

  it('sorts every list by the spec order', () => {
    const index = assembleIndex(richStages('base'));
    const ids = index.entities.map((e) => e.id);
    expect(ids).toEqual([...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
    expect(ids).toHaveLength(30);

    const order = index.dependencies.map((d) => `${d.sourceId}\n${d.type}\n${d.targetId}`);
    expect(order).toEqual([...order].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));

    const withEvidence = index.dependencies.filter((d) => d.evidence.length > 0);
    expect(withEvidence).toHaveLength(1);
    expect(withEvidence[0]?.evidence).toEqual([range(2, 1), range(2, 5), range(9)]);

    expect(
      index.unresolvedReferences.map((u) => [u.sourceId.split('|').pop(), u.expression.text]),
    ).toEqual([
      ['Checkout', 'a()'],
      ['Checkout', 'b()'],
      ['placeOrder', 'save(x)'],
    ]);
    for (const u of index.unresolvedReferences) {
      expect(u.candidateTargetIds).toEqual(
        [...u.candidateTargetIds].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
      );
    }
  });

  it('sums external calls and returns the sorted, de-duplicated union of limitations', () => {
    const index = assembleIndex(richStages('base'));
    expect(index.externalCallCount).toBe(5);
    // No path first, then by path. UTF-16 code units: an emoji (D83D) sorts before U+FF5E.
    expect(index.diagnostics).toEqual([
      { code: 'INLINE_CODE_NOT_ANALYZED', message: 'inline' },
      { code: 'X', message: '\u{1F600}' },
      { code: 'X', message: '\uFF5E' },
      { code: 'PARSE_ERROR', message: 'a', path: 'client/src/a.ts', range: range(1) },
      { code: 'PARSE_ERROR', message: 'b', path: 'client/src/a.ts', range: range(2) },
    ]);
  });

  it('keeps an entity added by a resolver', () => {
    const index = assembleIndex(richStages('base'));
    expect(index.entities.map((e) => e.key)).toContain(
      'server|server/src/models/order.ts|model|Order',
    );
  });

  it('is byte-identical when every input list is in another order', () => {
    for (const revision of ['base', 'head'] as const) {
      const stages = richStages(revision);
      const want = JSON.stringify(assembleIndex(stages));
      for (const seed of [1, 2, 3, 42, 1000]) {
        expect(JSON.stringify(assembleIndex(shuffleAll(stages, seed)))).toBe(want);
      }
    }
  });
});

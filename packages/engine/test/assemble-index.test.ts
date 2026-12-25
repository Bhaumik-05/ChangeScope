import {
  ChangeScopeError,
  type Dependency,
  type Limitation,
  RepositoryIndexSchema,
} from '@cs/contracts';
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

// F05 T2, AC7, AC8 and the dropped edge of AC3: stage output that does not fit together.

const CHECKOUT = 'client|client/src/Checkout.tsx|component|Checkout';
const PLACE_ORDER = 'client|client/src/api.ts|function|placeOrder';
const FORMAT_TOTAL = 'client|client/src/format.js|function|formatTotal';

const dependency = (
  sha: string,
  source: string,
  target: string,
  type: Dependency['type'],
  status: Dependency['status'] = 'resolved',
  rule = 'r',
  evidence: Dependency['evidence'] = [],
): Dependency => ({
  sourceId: `${sha}:${source}`,
  targetId: `${sha}:${target}`,
  type,
  status,
  rule,
  evidence,
});

/** The hand-written base data with more dependencies added to its one resolver. */
function withDependencies(added: Dependency[]): StageResults {
  const stages = stagesFromExpected('base');
  const [first] = stages.resolvers;
  if (first === undefined) throw new Error('The helper makes one resolver.');
  return {
    ...stages,
    resolvers: [{ ...first, dependencies: [...first.dependencies, ...added] }],
  };
}

function failureOf(stages: StageResults): ChangeScopeError {
  try {
    assembleIndex(stages);
  } catch (error) {
    if (error instanceof ChangeScopeError) return error;
    throw error;
  }
  throw new Error('assembleIndex did not fail.');
}

const secretPath = 'C:\\Users\\someone\\secret-project\\a.ts';
const looksAbsolute = /[A-Za-z]:\\|\/(Users|home)\/|secret-project/;

describe('assembleIndex with stage output that does not fit', () => {
  const clean = assembleIndex(stagesFromExpected('base'));

  function withEntity(change: (e: StageResults['parse']['entities'][number]) => unknown) {
    const stages = stagesFromExpected('base');
    const [first, ...rest] = stages.parse.entities;
    if (first === undefined) throw new Error('No entity.');
    return {
      ...stages,
      parse: {
        ...stages.parse,
        entities: [change(first), ...rest] as typeof stages.parse.entities,
      },
    };
  }

  it('fails with INVALID_STAGE_OUTPUT for a duplicate id and returns no index', () => {
    const stages = stagesFromExpected('base');
    const [first] = stages.parse.entities;
    if (first === undefined) throw new Error('No entity.');
    const duplicated = {
      ...stages,
      parse: {
        ...stages.parse,
        entities: [...stages.parse.entities, { ...first, path: secretPath, name: 'other' }],
      },
    };
    const error = failureOf(duplicated);
    expect(error.code).toBe('INVALID_STAGE_OUTPUT');
    expect(error.message).not.toMatch(looksAbsolute);
  });

  it('fails when an id does not belong to this revision or is not <SHA>:<key>', () => {
    for (const id of [
      (key: string) => `${HEAD_SHA}:${key}`,
      (key: string) => `${BASE_SHA}:${key}x`,
      (_key: string) => 'no-sha-and-no-key',
      (key: string) => key,
    ]) {
      const error = failureOf(withEntity((e) => ({ ...e, id: id(e.key), path: secretPath })));
      expect(error.code).toBe('INVALID_STAGE_OUTPUT');
      expect(error.message).not.toMatch(looksAbsolute);
    }
  });

  it('fails when the assembled index does not pass RepositoryIndexSchema', () => {
    const endpointWithoutDetails = stagesFromExpected('base');
    const endpoint = endpointWithoutDetails.parse.entities.find((e) => e.kind === 'endpoint');
    if (endpoint === undefined) throw new Error('No endpoint.');
    const { details: _details, ...bare } = endpoint;
    const stages = {
      ...endpointWithoutDetails,
      parse: {
        ...endpointWithoutDetails.parse,
        entities: endpointWithoutDetails.parse.entities.map((e) =>
          e.id === endpoint.id ? { ...bare, path: secretPath } : e,
        ),
      },
    };
    const error = failureOf(stages);
    expect(error.code).toBe('INVALID_STAGE_OUTPUT');
    expect(error.message).not.toMatch(looksAbsolute);
  });

  it('drops a dependency with an unknown source or target and reports it', () => {
    const stages = withDependencies([
      dependency(BASE_SHA, CHECKOUT, 'client|client/src/missing.ts|function|gone', 'CALLS'),
      dependency(BASE_SHA, 'client|client/src/missing.ts|function|gone', CHECKOUT, 'CALLS'),
    ]);
    const index = assembleIndex(stages);
    expect(index.dependencies).toEqual(clean.dependencies);
    expect(index.entities).toEqual(clean.entities);
    expect(index.files).toEqual(clean.files);
    expect(index.diagnostics).toHaveLength(2);
    for (const limitation of index.diagnostics) {
      expect(limitation.code).toBe('DANGLING_DEPENDENCY');
      expect(JSON.stringify(limitation)).not.toMatch(/gone|missing/);
    }
  });

  it('drops a dependency whose target carries the other revision SHA', () => {
    const index = assembleIndex(
      withDependencies([
        {
          ...dependency(BASE_SHA, FORMAT_TOTAL, PLACE_ORDER, 'CALLS'),
          targetId: `${HEAD_SHA}:${PLACE_ORDER}`,
        },
        {
          ...dependency(BASE_SHA, FORMAT_TOTAL, PLACE_ORDER, 'REFERENCES'),
          sourceId: `${HEAD_SHA}:${FORMAT_TOTAL}`,
        },
      ]),
    );
    expect(index.dependencies).toEqual(clean.dependencies);
    expect(index.diagnostics.map((l) => l.code)).toEqual([
      'DANGLING_DEPENDENCY',
      'DANGLING_DEPENDENCY',
    ]);
  });

  it('drops an unresolved reference with an unknown source and keeps the others', () => {
    const stages = stagesFromExpected('base');
    const [first] = stages.resolvers;
    if (first === undefined) throw new Error('No resolver.');
    const reference = (sourceId: string) => ({
      sourceId,
      expression: text('f()'),
      reason: 'ambiguous',
      range: range(4),
      candidateTargetIds: [`${BASE_SHA}:${PLACE_ORDER}`, `${BASE_SHA}:${FORMAT_TOTAL}`],
    });
    const index = assembleIndex({
      ...stages,
      resolvers: [
        {
          ...first,
          unresolvedReferences: [
            reference(`${BASE_SHA}:${CHECKOUT}`),
            reference(`${BASE_SHA}:nobody`),
          ],
        },
      ],
    });
    expect(index.unresolvedReferences).toHaveLength(1);
    expect(index.unresolvedReferences[0]?.candidateTargetIds).toHaveLength(2);
    expect(index.dependencies).toEqual(clean.dependencies);
    expect(index.diagnostics.map((l) => l.code)).toEqual(['DANGLING_DEPENDENCY']);
  });

  it('merges a dependency reported twice into one edge with the weaker status', () => {
    const a = dependency(BASE_SHA, FORMAT_TOTAL, PLACE_ORDER, 'CALLS', 'resolved', 'b-rule', [
      range(9),
      range(2),
    ]);
    const b = dependency(BASE_SHA, FORMAT_TOTAL, PLACE_ORDER, 'CALLS', 'inferred', 'a-rule', [
      range(5),
      range(2),
    ]);
    for (const order of [
      [a, b],
      [b, a],
    ]) {
      const index = assembleIndex(withDependencies(order));
      const merged = index.dependencies.filter(
        (d) => d.sourceId.endsWith(FORMAT_TOTAL) && d.targetId.endsWith(PLACE_ORDER),
      );
      expect(index.dependencies).toHaveLength(clean.dependencies.length + 1);
      expect(merged).toHaveLength(1);
      expect(merged[0]?.status).toBe('inferred');
      expect(merged[0]?.rule).toBe('a-rule');
      expect(merged[0]?.evidence).toEqual([range(2), range(5), range(9)]);
    }
  });

  it('merges across resolvers and keeps resolved only when both are resolved', () => {
    const stages = stagesFromExpected('base');
    const [first] = stages.resolvers;
    if (first === undefined) throw new Error('No resolver.');
    const one = (status: Dependency['status']) => ({
      ...first,
      dependencies: [dependency(BASE_SHA, FORMAT_TOTAL, PLACE_ORDER, 'CALLS', status)],
    });
    const statusOf = (a: Dependency['status'], b: Dependency['status']) =>
      assembleIndex({
        ...stages,
        resolvers: [{ ...first, dependencies: [] }, one(a), one(b)],
      }).dependencies.filter(
        (d) => d.sourceId.endsWith(FORMAT_TOTAL) && d.targetId.endsWith(PLACE_ORDER),
      );
    expect(statusOf('resolved', 'resolved').map((d) => d.status)).toEqual(['resolved']);
    expect(statusOf('inferred', 'resolved').map((d) => d.status)).toEqual(['inferred']);
    expect(statusOf('inferred', 'inferred').map((d) => d.status)).toEqual(['inferred']);
  });

  it('keeps two dependencies of different types between the same entities', () => {
    const index = assembleIndex(
      withDependencies([
        dependency(BASE_SHA, FORMAT_TOTAL, PLACE_ORDER, 'CALLS'),
        dependency(BASE_SHA, FORMAT_TOTAL, PLACE_ORDER, 'REFERENCES'),
      ]),
    );
    expect(index.dependencies).toHaveLength(clean.dependencies.length + 2);
  });

  it('keeps a self dependency and a cycle of two entities', () => {
    const index = assembleIndex(
      withDependencies([
        dependency(BASE_SHA, PLACE_ORDER, PLACE_ORDER, 'REFERENCES'),
        dependency(BASE_SHA, FORMAT_TOTAL, PLACE_ORDER, 'CALLS'),
        dependency(BASE_SHA, PLACE_ORDER, FORMAT_TOTAL, 'CALLS'),
      ]),
    );
    expect(index.dependencies).toHaveLength(clean.dependencies.length + 3);
    expect(index.diagnostics).toEqual([]);
  });
});

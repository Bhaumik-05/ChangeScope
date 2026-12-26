import type { Layer } from '@cs/contracts';
import type { ExpectedResult } from '@cs/fixtures-tools';
import { describe, expect, it } from 'vitest';
import { buildGraph } from '../src/graph/build-graph.ts';
import { type NeighbourOptions, neighbours } from '../src/graph/neighbours.ts';
import { assembleIndex } from '../src/pipelines/assemble-index.ts';
import type { StageResults } from '../src/pipelines/stages.ts';
import { BASE_SHA, HEAD_SHA, type Revision, stagesFromExpected } from './helpers/from-expected.ts';

// F05 T5: neighbours on the hand-written mern-orders data. AC3, AC4, AC5, AC6, AC11, AC12.

const sha = (revision: Revision) => (revision === 'base' ? BASE_SHA : HEAD_SHA);
const id = (key: string, revision: Revision = 'base') => `${sha(revision)}:${key}`;
const graphOf = (stages: StageResults) => buildGraph(assembleIndex(stages));
const base = graphOf(stagesFromExpected('base'));

const ORDER_SCHEMA = 'server|server/src/models/order.ts|schema|OrderSchema';
const ORDER = 'server|server/src/models/order.ts|model|Order';
const CREATE_ORDER = 'server|server/src/controllers/orders.ts|function|createOrder';
const ENDPOINT = 'server|server/src/routes/orders.ts|endpoint|POST /api/orders';
const PLACE_ORDER = 'client|client/src/api.ts|function|placeOrder';
const ORDER_ITEM = 'client|client/src/api.ts|interface|OrderItem';
const CHECKOUT = 'client|client/src/Checkout.tsx|component|Checkout';
const FORMAT_TOTAL = 'client|client/src/format.js|function|formatTotal';
const MAIN = 'client|client/src/main.jsx|file|main.jsx';
const CHECKOUT_TEST = 'client|client/test/Checkout.test.tsx|file|Checkout.test.tsx';
const INDEX_HTML = 'client|client/index.html|document|index.html';
const DECOY = 'warehouse|warehouse/src/queue.ts|function|placeOrder';

const incoming = (extra: Partial<NeighbourOptions> = {}): NeighbourOptions => ({
  direction: 'incoming',
  ...extra,
});
/** The result's nodes as `[distance, key]`. */
const walk = (result: ReturnType<typeof neighbours>) =>
  result.nodes.map((n) => [n.distance, n.entity.key] as const);
const rows = (result: ReturnType<typeof neighbours>) =>
  result.edges.map((e) => `${e.sourceId.slice(41)} ${e.type} ${e.targetId.slice(41)}`);

describe('neighbours from OrderSchema over incoming edges (AC11)', () => {
  const start = id(ORDER_SCHEMA);

  it('returns the nine nodes with their distances, each once, and the edges between them', () => {
    const result = neighbours(base, start, incoming({ maxDepth: 10 }));
    expect(walk(result)).toEqual([
      [0, ORDER_SCHEMA],
      [1, ORDER],
      [2, CREATE_ORDER],
      [3, ENDPOINT],
      [4, PLACE_ORDER],
      [5, CHECKOUT],
      [6, MAIN],
      [6, CHECKOUT_TEST],
      [7, INDEX_HTML],
    ]);
    expect(result.truncated).toEqual([]);
    expect(result.limitsApplied).toEqual([]);
    // Hand-listed from expected.json: the dependencies whose two ends are both returned.
    expect(rows(result).sort()).toEqual(
      [
        `${CHECKOUT} CALLS ${PLACE_ORDER}`,
        `${CHECKOUT_TEST} REFERENCES ${CHECKOUT}`,
        `${CREATE_ORDER} WRITES ${ORDER}`,
        `${ENDPOINT} HANDLED_BY ${CREATE_ORDER}`,
        `${INDEX_HTML} LOADS_SCRIPT ${MAIN}`,
        `${MAIN} REFERENCES ${CHECKOUT}`,
        `${ORDER} USES_SCHEMA ${ORDER_SCHEMA}`,
        `${PLACE_ORDER} REQUESTS ${ENDPOINT}`,
      ].sort(),
    );
  });

  it('returns edges in edge sort order', () => {
    const result = neighbours(base, start, incoming({ maxDepth: 10 }));
    const order = result.edges.map((e) => `${e.sourceId}\n${e.type}\n${e.targetId}`);
    expect(order).toEqual([...order].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
  });

  it('stops at depth 3 and says the depth cut the result', () => {
    const result = neighbours(base, start, incoming({ maxDepth: 3 }));
    expect(walk(result).map(([, key]) => key)).toEqual([
      ORDER_SCHEMA,
      ORDER,
      CREATE_ORDER,
      ENDPOINT,
    ]);
    expect(result.edges).toHaveLength(3);
    expect(result.truncated).toEqual(['DEPTH']);
  });

  it('cuts at maxNodes 2 and says the node limit cut the result', () => {
    const result = neighbours(base, start, incoming({ maxDepth: 10, maxNodes: 2 }));
    expect(walk(result)).toEqual([
      [0, ORDER_SCHEMA],
      [1, ORDER],
    ]);
    expect(result.truncated).toEqual(['NODES']);
  });

  it('lists both reasons when both limits cut', () => {
    const result = neighbours(base, start, incoming({ maxDepth: 3, maxNodes: 2 }));
    expect(result.nodes).toHaveLength(2);
    expect(result.truncated).toEqual(['DEPTH', 'NODES']);
  });

  it('uses depth 1 and 300 nodes by default', () => {
    const result = neighbours(base, start, incoming());
    expect(walk(result).map(([, key]) => key)).toEqual([ORDER_SCHEMA, ORDER]);
    expect(result.truncated).toEqual(['DEPTH']);
    expect(result.limitsApplied).toEqual([]);
  });

  it('lowers depth 50 and 5,000 nodes to the limits, lists them and is not truncated', () => {
    const result = neighbours(base, start, incoming({ maxDepth: 50, maxNodes: 5000 }));
    expect(result.nodes).toHaveLength(9);
    expect(result.limitsApplied).toEqual(['DEPTH', 'NODES']);
    expect(result.truncated).toEqual([]);
    const onlyDepth = neighbours(base, start, incoming({ maxDepth: 50 }));
    expect(onlyDepth.limitsApplied).toEqual(['DEPTH']);
    expect(onlyDepth.nodes).toHaveLength(9);
  });

  it('lowers a request to configurable limits', () => {
    const depth = neighbours(base, start, incoming({ maxDepth: 5, limits: { maxDepth: 2 } }));
    expect(walk(depth).map(([d]) => d)).toEqual([0, 1, 2]);
    expect(depth.limitsApplied).toEqual(['DEPTH']);
    expect(depth.truncated).toEqual(['DEPTH']);

    const nodes = neighbours(base, start, incoming({ maxDepth: 10, limits: { maxNodes: 3 } }));
    expect(nodes.nodes).toHaveLength(3);
    expect(nodes.limitsApplied).toEqual(['NODES']);
    expect(nodes.truncated).toEqual(['NODES']);
  });
});

describe('neighbours with a layer filter (AC12)', () => {
  it('returns no client node, does not pass through one, and is not truncated by it', () => {
    const result = neighbours(
      base,
      id(ORDER_SCHEMA),
      incoming({ maxDepth: 10, layers: new Set<Layer>(['server']) }),
    );
    expect(walk(result).map(([, key]) => key)).toEqual([
      ORDER_SCHEMA,
      ORDER,
      CREATE_ORDER,
      ENDPOINT,
    ]);
    expect(result.nodes.every((n) => n.entity.layer === 'server')).toBe(true);
    expect(result.truncated).toEqual([]);
  });

  it('does not walk through a removed node', () => {
    // Without client, placeOrder is removed, so Checkout behind it is not reached either.
    const result = neighbours(
      base,
      id(ENDPOINT),
      incoming({ maxDepth: 10, layers: new Set<Layer>(['server', 'test']) }),
    );
    expect(walk(result).map(([, key]) => key)).toEqual([ENDPOINT]);
    expect(result.truncated).toEqual([]);
  });

  it('keeps a start entity of another layer', () => {
    const result = neighbours(base, id(PLACE_ORDER), {
      direction: 'outgoing',
      maxDepth: 1,
      layers: new Set<Layer>(['server']),
    });
    expect(walk(result)).toEqual([
      [0, PLACE_ORDER],
      [1, ENDPOINT],
    ]);
    const alone = neighbours(
      base,
      id(PLACE_ORDER),
      incoming({ layers: new Set<Layer>(['server']) }),
    );
    expect(walk(alone)).toEqual([[0, PLACE_ORDER]]);
    expect(alone.truncated).toEqual([]);
  });
});

describe('neighbours: directions, cuts and errors', () => {
  it('follows outgoing edges with their arrows and both directions together', () => {
    const out = neighbours(base, id(CHECKOUT), { direction: 'outgoing', maxDepth: 1 });
    expect(walk(out).map(([, key]) => key)).toEqual([
      CHECKOUT,
      PLACE_ORDER,
      ORDER_ITEM,
      FORMAT_TOTAL,
    ]);
    const both = neighbours(base, id(CHECKOUT), { direction: 'both', maxDepth: 1 });
    expect(both.nodes).toHaveLength(6);
    expect(both.truncated).toEqual(['DEPTH']);
  });

  it('cuts a level in id order', () => {
    const result = neighbours(base, id(CHECKOUT), { direction: 'both', maxDepth: 1, maxNodes: 3 });
    expect(walk(result)).toEqual([
      [0, CHECKOUT],
      [1, PLACE_ORDER],
      [1, ORDER_ITEM],
    ]);
    // Three of the five neighbours are left out, and the depth also stops short of placeOrder's.
    expect(result.truncated).toEqual(['DEPTH', 'NODES']);
  });

  it('fails with ENTITY_NOT_FOUND for an unknown id and for an id of the other revision', () => {
    for (const unknown of ['nope', id(CHECKOUT, 'head')]) {
      expect(() => neighbours(base, unknown, incoming())).toThrow(
        expect.objectContaining({ code: 'ENTITY_NOT_FOUND' }),
      );
    }
  });

  it('never returns a node of the other revision', () => {
    const head = graphOf(stagesFromExpected('head'));
    for (const node of head.nodes) {
      const result = neighbours(head, node.id, { direction: 'both', maxDepth: 10 });
      expect(result.nodes.every((n) => n.id.startsWith(HEAD_SHA))).toBe(true);
    }
  });

  it('visits each node once in a cycle and with a self dependency', () => {
    const dep = (source: string, target: string) => ({
      source,
      target,
      type: 'CALLS' as const,
      status: 'resolved' as const,
    });
    const A = 'server|server/a.ts|function|a';
    const B = 'server|server/b.ts|function|b';
    const expected: ExpectedResult = {
      base: {
        entities: [A, B],
        dependencies: [dep(A, B), dep(B, A), dep(A, A)],
        unresolvedReferences: [],
      },
      head: { entities: [], dependencies: [], unresolvedReferences: [] },
      changedEntities: [],
      impacts: [],
      recommendedTests: [],
    };
    const graph = graphOf(stagesFromExpected('base', expected));
    for (const direction of ['incoming', 'outgoing', 'both'] as const) {
      const result = neighbours(graph, id(A), { direction, maxDepth: 10 });
      expect(walk(result)).toEqual([
        [0, A],
        [1, B],
      ]);
      expect(result.edges).toHaveLength(3);
      expect(result.truncated).toEqual([]);
    }
  });
});

describe('neighbours and the decoy and unresolved references (AC4, AC6)', () => {
  it('never reaches the decoy placeOrder from the client one, or the other way', () => {
    const fromDecoy = neighbours(base, id(DECOY), { direction: 'both', maxDepth: 10 });
    expect(walk(fromDecoy)).toEqual([[0, DECOY]]);
    expect(fromDecoy.edges).toEqual([]);
    expect(fromDecoy.truncated).toEqual([]);
    for (const node of base.nodes) {
      if (node.id === id(DECOY)) continue;
      const result = neighbours(base, node.id, { direction: 'both', maxDepth: 10 });
      expect(result.nodes.map((n) => n.id)).not.toContain(id(DECOY));
    }
  });

  it('does not follow an unresolved reference to its candidates', () => {
    const stages = stagesFromExpected('base');
    const [first] = stages.resolvers;
    if (first === undefined) throw new Error('No resolver.');
    const graph = graphOf({
      ...stages,
      resolvers: [
        {
          ...first,
          unresolvedReferences: [
            {
              sourceId: id(FORMAT_TOTAL),
              expression: { text: 'placeOrder()', truncated: false },
              reason: 'two functions have this name',
              range: { startLine: 3, startColumn: 1, endLine: 3, endColumn: 13 },
              candidateTargetIds: [id(PLACE_ORDER), id(DECOY)],
            },
          ],
        },
      ],
    });
    expect(graph.unresolvedReferences).toHaveLength(1);
    const out = neighbours(graph, id(FORMAT_TOTAL), { direction: 'outgoing', maxDepth: 10 });
    expect(walk(out)).toEqual([[0, FORMAT_TOTAL]]);
    const fromCandidate = neighbours(graph, id(DECOY), { direction: 'both', maxDepth: 10 });
    expect(walk(fromCandidate)).toEqual([[0, DECOY]]);
    const viaClient = neighbours(graph, id(PLACE_ORDER), { direction: 'incoming', maxDepth: 1 });
    expect(viaClient.nodes.map((n) => n.id)).not.toContain(id(FORMAT_TOTAL));
  });
});

describe('neighbours with the input in another order (AC5)', () => {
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

  it('gives identical results', () => {
    const stages = stagesFromExpected('base');
    const optionSets: NeighbourOptions[] = [
      { direction: 'incoming', maxDepth: 10 },
      { direction: 'both', maxDepth: 3, maxNodes: 4 },
      { direction: 'both', maxDepth: 1, maxNodes: 3 },
      { direction: 'outgoing', maxDepth: 10, layers: new Set<Layer>(['client']) },
    ];
    const starts = [id(ORDER_SCHEMA), id(CHECKOUT), id(DECOY)];
    const run = (graph: typeof base) =>
      JSON.stringify(starts.flatMap((s) => optionSets.map((o) => neighbours(graph, s, o))));
    const want = run(base);
    for (const seed of [1, 7, 99]) {
      const other: StageResults = {
        ...stages,
        parse: { ...stages.parse, entities: shuffled(stages.parse.entities, seed) },
        resolvers: stages.resolvers.map((r) => ({
          ...r,
          dependencies: shuffled(r.dependencies, seed + 1),
        })),
      };
      expect(run(graphOf(other))).toBe(want);
    }
  });
});

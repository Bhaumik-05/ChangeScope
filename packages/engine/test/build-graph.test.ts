import type { Dependency, RepositoryIndex } from '@cs/contracts';
import type { ExpectedResult } from '@cs/fixtures-tools';
import { describe, expect, it } from 'vitest';
import { buildGraph } from '../src/graph/build-graph.ts';
import type { DependencyGraph } from '../src/graph/graph.ts';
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

// F05 T4: buildGraph on the hand-written mern-orders data. AC1, AC2, AC3, AC4 (node), AC6 (graph).

const expected = readExpected();
const sha = (revision: Revision) => (revision === 'base' ? BASE_SHA : HEAD_SHA);
const graphOf = (revision: Revision) => buildGraph(assembleIndex(stagesFromExpected(revision)));
const id = (revision: Revision, key: string) => `${sha(revision)}:${key}`;

const CHECKOUT = 'client|client/src/Checkout.tsx|component|Checkout';
const PLACE_ORDER = 'client|client/src/api.ts|function|placeOrder';
const ORDER_ITEM = 'client|client/src/api.ts|interface|OrderItem';
const FORMAT_TOTAL = 'client|client/src/format.js|function|formatTotal';
const MAIN = 'client|client/src/main.jsx|file|main.jsx';
const CHECKOUT_TEST = 'client|client/test/Checkout.test.tsx|file|Checkout.test.tsx';
const ENDPOINT = 'server|server/src/routes/orders.ts|endpoint|POST /api/orders';
const DECOY = 'warehouse|warehouse/src/queue.ts|function|placeOrder';

/** Edge ends as `TYPE key`, with the SHA taken off. */
const ends = (revision: Revision, edges: readonly Dependency[], end: 'sourceId' | 'targetId') =>
  edges.map((e) => `${e.type} ${e[end].slice(sha(revision).length + 1)}`);

describe('buildGraph on mern-orders', () => {
  for (const revision of ['base', 'head'] as const) {
    describe(revision, () => {
      const graph = graphOf(revision);

      it('has 30 nodes and 26 edges, and records its commit SHA and engine version', () => {
        expect(graph.nodes).toHaveLength(30);
        expect(graph.edges).toHaveLength(26);
        expect(graph.commitSha).toBe(sha(revision));
        expect(graph.engineVersion).toBe(ENGINE_VERSION);
        expect(graph.nodes.map((n) => n.entity.key).sort()).toEqual(
          [...expected[revision].entities].sort(),
        );
      });

      it('lists the edges of Checkout in type, then other-end order', () => {
        expect(ends(revision, graph.outgoing(id(revision, CHECKOUT)), 'targetId')).toEqual([
          `CALLS ${PLACE_ORDER}`,
          `CALLS ${FORMAT_TOTAL}`,
          `REFERENCES ${ORDER_ITEM}`,
        ]);
        expect(ends(revision, graph.incoming(id(revision, CHECKOUT)), 'sourceId')).toEqual([
          `REFERENCES ${MAIN}`,
          `REFERENCES ${CHECKOUT_TEST}`,
        ]);
      });

      it('has no edge from placeOrder in api.ts to Checkout', () => {
        const targets = graph.outgoing(id(revision, PLACE_ORDER)).map((e) => e.targetId);
        expect(targets).not.toContain(id(revision, CHECKOUT));
        expect(
          graph.edges.some(
            (e) =>
              e.sourceId === id(revision, PLACE_ORDER) && e.targetId === id(revision, CHECKOUT),
          ),
        ).toBe(false);
      });

      it('puts every edge in the outgoing list of its source and the incoming list of its target only', () => {
        let outgoingTotal = 0;
        let incomingTotal = 0;
        for (const node of graph.nodes) {
          const out = graph.outgoing(node.id);
          const inc = graph.incoming(node.id);
          outgoingTotal += out.length;
          incomingTotal += inc.length;
          expect(out.every((e) => e.sourceId === node.id)).toBe(true);
          expect(inc.every((e) => e.targetId === node.id)).toBe(true);
        }
        expect(outgoingTotal).toBe(graph.edges.length);
        expect(incomingTotal).toBe(graph.edges.length);
        for (const edge of graph.edges) {
          expect(graph.outgoing(edge.sourceId).filter((e) => e === edge)).toHaveLength(1);
          expect(graph.incoming(edge.targetId).filter((e) => e === edge)).toHaveLength(1);
        }
      });

      it('has the decoy placeOrder as a node with no edges and a different key', () => {
        const decoy = graph.node(id(revision, DECOY));
        expect(decoy?.entity.key).toBe(DECOY);
        expect(DECOY).not.toBe(PLACE_ORDER);
        expect(graph.outgoing(id(revision, DECOY))).toEqual([]);
        expect(graph.incoming(id(revision, DECOY))).toEqual([]);
        expect(graph.nodeByKey(PLACE_ORDER)?.id).toBe(id(revision, PLACE_ORDER));
      });
    });
  }

  it('keeps type, status, rule and evidence on an edge', () => {
    const stages = stagesFromExpected('base');
    const evidence = [{ startLine: 4, startColumn: 3, endLine: 4, endColumn: 9 }];
    const marked: StageResults = {
      ...stages,
      resolvers: stages.resolvers.map((r) => ({
        ...r,
        dependencies: r.dependencies.map((d) =>
          d.type === 'REQUESTS' ? { ...d, rule: 'http-client', evidence } : d,
        ),
      })),
    };
    const graph = buildGraph(assembleIndex(marked));
    const [edge, ...others] = graph
      .outgoing(id('base', PLACE_ORDER))
      .filter((e) => e.targetId === id('base', ENDPOINT));
    expect(others).toEqual([]);
    expect(edge).toMatchObject({
      type: 'REQUESTS',
      status: 'inferred',
      rule: 'http-client',
      evidence,
    });
  });

  it('finds entities by id, key, path, package and layer', () => {
    const graph = graphOf('base');
    expect(graph.node(id('base', CHECKOUT))?.entity.name).toBe('Checkout');
    expect(graph.node(id('head', CHECKOUT))).toBeUndefined();
    expect(graph.nodeByKey(CHECKOUT)?.id).toBe(id('base', CHECKOUT));
    expect(graph.nodeByKey('nope')).toBeUndefined();
    // Containment is navigation only: it adds no edge.
    expect(graph.inFile('client/src/api.ts').map((e) => e.key)).toEqual([
      'client|client/src/api.ts|file|api.ts',
      PLACE_ORDER,
      ORDER_ITEM,
    ]);
    expect(graph.inPackage('warehouse').map((e) => e.key)).toEqual([
      'warehouse|warehouse/src/queue.ts|file|queue.ts',
      DECOY,
      'warehouse|warehouse|package|warehouse',
    ]);
    expect(graph.inLayer('test').map((e) => e.path)).toEqual([
      'client/test/Checkout.test.tsx',
      'server/test/orders.test.ts',
    ]);
    expect(graph.inFile('no/such/file.ts')).toEqual([]);
    expect(graph.edges).toHaveLength(26);
  });

  it('keeps what the index holds beyond entities and edges', () => {
    const stages = stagesFromExpected('base');
    const [first] = stages.resolvers;
    if (first === undefined) throw new Error('No resolver.');
    const index = assembleIndex({
      ...stages,
      resolvers: [
        {
          ...first,
          externalCallCount: 4,
          limitations: [{ code: 'INLINE_CODE_NOT_ANALYZED', message: 'inline' }],
        },
      ],
    });
    const graph = buildGraph(index);
    expect(graph.externalCallCount).toBe(4);
    expect(graph.diagnostics).toEqual(index.diagnostics);
    expect(graph.files).toEqual(index.files);
    expect(graph.unresolvedReferences).toEqual([]);
    expect(graph.index).toEqual(index);
  });
});

describe('buildGraph and the other revision', () => {
  const entity = (key: string) => key;
  const F = 'server|server/src/a.ts|function|f';
  const G = 'server|server/src/b.ts|function|g';
  const dep = (source: string, target: string) => ({
    source,
    target,
    type: 'CALLS' as const,
    status: 'resolved' as const,
  });
  const none = { unresolvedReferences: [] };
  const custom: ExpectedResult = {
    base: { entities: [entity(F), entity(G)], dependencies: [dep(G, F)], ...none },
    head: { entities: [entity(F)], dependencies: [], ...none },
    changedEntities: [],
    impacts: [],
    recommendedTests: [],
  };

  it('holds the edge in the base graph and not in the head graph', () => {
    const base = buildGraph(assembleIndex(stagesFromExpected('base', custom)));
    expect(base.edges).toHaveLength(1);
    expect(base.incoming(id('base', F))).toHaveLength(1);

    // The head input still has an edge whose target carries the base SHA: it is dropped.
    const headStages = stagesFromExpected('head', custom);
    const [resolver] = headStages.resolvers;
    if (resolver === undefined) throw new Error('No resolver.');
    const stray: Dependency = {
      sourceId: id('head', F),
      targetId: id('base', F),
      type: 'CALLS',
      status: 'resolved',
      rule: 'fixture',
      evidence: [],
    };
    const headIndex = assembleIndex({
      ...headStages,
      resolvers: [{ ...resolver, dependencies: [stray] }],
    });
    expect(headIndex.diagnostics.map((l) => l.code)).toEqual(['DANGLING_DEPENDENCY']);

    const head = buildGraph(headIndex);
    expect(head.edges).toEqual([]);
    expect(head.incoming(id('head', F))).toEqual([]);
    // No query returns a node of one revision from the other's graph.
    expect(head.node(id('base', F))).toBeUndefined();
    expect(head.node(id('base', G))).toBeUndefined();
    expect(head.nodeByKey(G)).toBeUndefined();
    expect(base.node(id('head', F))).toBeUndefined();
    expect(base.nodeByKey(F)?.id).toBe(id('base', F));
    expect(head.nodeByKey(F)?.id).toBe(id('head', F));
  });
});

describe('buildGraph with unresolved references', () => {
  it('keeps both candidates on the graph and makes no edge to either', () => {
    const stages = stagesFromExpected('base');
    const [first] = stages.resolvers;
    if (first === undefined) throw new Error('No resolver.');
    const reference = {
      sourceId: id('base', FORMAT_TOTAL),
      expression: { text: 'placeOrder()', truncated: false },
      reason: 'two functions have this name',
      range: { startLine: 3, startColumn: 1, endLine: 3, endColumn: 13 },
      candidateTargetIds: [id('base', PLACE_ORDER), id('base', DECOY)],
    };
    const graph = buildGraph(
      assembleIndex({
        ...stages,
        resolvers: [{ ...first, unresolvedReferences: [reference] }],
      }),
    );
    expect(graph.unresolvedReferences).toHaveLength(1);
    expect(graph.unresolvedReferences[0]?.candidateTargetIds).toHaveLength(2);
    expect(graph.edges).toHaveLength(26);
    expect(graph.outgoing(id('base', FORMAT_TOTAL))).toEqual([]);
    expect(graph.incoming(id('base', DECOY))).toEqual([]);
    expect(graph.incoming(id('base', PLACE_ORDER)).map((e) => e.sourceId)).not.toContain(
      id('base', FORMAT_TOTAL),
    );
  });
});

describe('buildGraph of an empty index', () => {
  const empty: StageResults = {
    snapshot: {
      commitSha: BASE_SHA,
      files: [],
      parsable: [],
      packages: [],
      testFiles: [],
      configFiles: [],
      limitations: [],
    },
    parse: { entities: [], limitations: [], files: [] },
    resolvers: [],
  };

  it('is a valid graph with no nodes, and any id is unknown', () => {
    const graph = buildGraph(assembleIndex(empty));
    expect(graph.nodes).toEqual([]);
    expect(graph.edges).toEqual([]);
    expect(graph.node('anything')).toBeUndefined();
    expect(graph.inLayer('server')).toEqual([]);
    expect(() => graph.outgoing('anything')).toThrow(
      expect.objectContaining({ code: 'ENTITY_NOT_FOUND' }),
    );
    expect(() => graph.incoming('anything')).toThrow(
      expect.objectContaining({ code: 'ENTITY_NOT_FOUND' }),
    );
  });
});

describe('buildGraph result', () => {
  it('cannot be changed, and does not follow later changes to the index it was built from', () => {
    const index: RepositoryIndex = assembleIndex(stagesFromExpected('base'));
    const graph: DependencyGraph = buildGraph(index);
    const checkoutId = id('base', CHECKOUT);

    expect(Object.isFrozen(graph)).toBe(true);
    expect(Object.isFrozen(graph.nodes)).toBe(true);
    expect(Object.isFrozen(graph.edges)).toBe(true);
    expect(Object.isFrozen(graph.outgoing(checkoutId))).toBe(true);
    expect(Object.isFrozen(graph.incoming(checkoutId))).toBe(true);
    expect(() => (graph.edges as Dependency[]).push(graph.edges[0] as Dependency)).toThrow(
      TypeError,
    );
    expect(() => {
      (graph.node(checkoutId)?.entity as { name: string }).name = 'changed';
    }).toThrow(TypeError);

    index.dependencies.pop();
    index.entities.pop();
    expect(graph.edges).toHaveLength(26);
    expect(graph.nodes).toHaveLength(30);
  });
});

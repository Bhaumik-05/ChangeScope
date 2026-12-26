import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildGraph } from '../src/graph/build-graph.ts';
import type { DependencyGraph } from '../src/graph/graph.ts';
import { createMemoryStore } from '../src/graph/memory-store.ts';
import { neighbours } from '../src/graph/neighbours.ts';
import type { GraphStore } from '../src/graph/store.ts';
import * as engine from '../src/index.ts';
import { assembleIndex } from '../src/pipelines/assemble-index.ts';
import { runStoreConformance } from '../src/testing/index.ts';
import { BASE_SHA, HEAD_SHA, type Revision, stagesFromExpected } from './helpers/from-expected.ts';

// F05 T6: the in-memory store and its conformance suite. AC6 (store part), AC9, AC10.

const graphOf = (revision: Revision) => buildGraph(assembleIndex(stagesFromExpected(revision)));
const id = (revision: Revision, key: string) =>
  `${revision === 'base' ? BASE_SHA : HEAD_SHA}:${key}`;
const FORMAT_TOTAL = 'client|client/src/format.js|function|formatTotal';
const PLACE_ORDER = 'client|client/src/api.ts|function|placeOrder';
const DECOY = 'warehouse|warehouse/src/queue.ts|function|placeOrder';

async function failure(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('The call did not fail.');
}

describe('the in-memory graph store (AC9)', () => {
  it('returns base and head by their SHA', async () => {
    const store = createMemoryStore();
    const base = graphOf('base');
    const head = graphOf('head');
    await store.put(base);
    await store.put(head);
    expect(await store.get(BASE_SHA)).toBe(base);
    expect(await store.get(HEAD_SHA)).toBe(head);
    expect(await store.has(BASE_SHA)).toBe(true);
    expect(await store.has('f'.repeat(40))).toBe(false);
  });

  it('replaces one graph without changing the other', async () => {
    const store = createMemoryStore();
    const head = graphOf('head');
    await store.put(graphOf('base'));
    await store.put(head);

    const smaller = buildGraph({
      ...graphOf('base').index,
      dependencies: graphOf('base').index.dependencies.slice(1),
    });
    await store.put(smaller);
    expect(await store.get(BASE_SHA)).toBe(smaller);
    expect((await store.get(BASE_SHA)).edges).toHaveLength(25);
    expect(await store.get(HEAD_SHA)).toBe(head);
    expect(head.edges).toHaveLength(26);
  });

  it('removes only the graph it is asked to remove', async () => {
    const store = createMemoryStore();
    await store.put(graphOf('base'));
    await store.put(graphOf('head'));
    expect(await store.remove(BASE_SHA)).toBe(true);
    expect(await store.has(BASE_SHA)).toBe(false);
    expect(await store.has(HEAD_SHA)).toBe(true);
    expect(await store.remove(BASE_SHA)).toBe(false);
  });

  it('fails with GRAPH_NOT_FOUND for an unknown SHA, with no path or SHA in the message', async () => {
    const store = createMemoryStore();
    await store.put(graphOf('base'));
    for (const sha of ['f'.repeat(40), HEAD_SHA]) {
      const error = await failure(store.get(sha));
      expect(error).toMatchObject({ code: 'GRAPH_NOT_FOUND' });
      expect((error as Error).message).not.toContain(sha);
    }
    await store.remove(BASE_SHA);
    expect(await failure(store.get(BASE_SHA))).toMatchObject({ code: 'GRAPH_NOT_FOUND' });
  });

  it('keeps two stores independent', async () => {
    const one = createMemoryStore();
    const two = createMemoryStore();
    await one.put(graphOf('base'));
    expect(await two.has(BASE_SHA)).toBe(false);
    await two.put(graphOf('head'));
    await one.remove(BASE_SHA);
    expect(await two.has(HEAD_SHA)).toBe(true);
  });

  it('gives back an unresolved reference with both candidates and no edge to either (AC6)', async () => {
    const stages = stagesFromExpected('base');
    const [first] = stages.resolvers;
    if (first === undefined) throw new Error('No resolver.');
    const graph = buildGraph(
      assembleIndex({
        ...stages,
        resolvers: [
          {
            ...first,
            unresolvedReferences: [
              {
                sourceId: id('base', FORMAT_TOTAL),
                expression: { text: 'placeOrder()', truncated: false },
                reason: 'two functions have this name',
                range: { startLine: 3, startColumn: 1, endLine: 3, endColumn: 13 },
                candidateTargetIds: [id('base', PLACE_ORDER), id('base', DECOY)],
              },
            ],
          },
        ],
      }),
    );
    const store = createMemoryStore();
    await store.put(graph);
    const back = await store.get(BASE_SHA);
    expect(back.unresolvedReferences).toHaveLength(1);
    expect(back.unresolvedReferences[0]?.candidateTargetIds).toEqual(
      [id('base', PLACE_ORDER), id('base', DECOY)].sort(),
    );
    expect(back.edges).toHaveLength(26);
    expect(back.outgoing(id('base', FORMAT_TOTAL))).toEqual([]);
    const walk = neighbours(back, id('base', FORMAT_TOTAL), { direction: 'both', maxDepth: 10 });
    expect(walk.nodes.map((n) => n.id)).not.toContain(id('base', DECOY));
  });
});

describe('the conformance suite (AC10)', () => {
  it('is passed by the in-memory store', async () => {
    expect(await runStoreConformance(() => createMemoryStore())).toEqual([]);
  });

  it('fails a store that returns outgoing edges for incoming', async () => {
    const wrong = (): GraphStore => {
      const inner = createMemoryStore();
      return {
        ...inner,
        get: async (sha) => {
          const graph = await inner.get(sha);
          return Object.freeze({ ...graph, incoming: graph.outgoing }) as DependencyGraph;
        },
      };
    };
    const failures = await runStoreConformance(wrong);
    expect(failures.length).toBeGreaterThan(0);
  });

  it('fails a store whose put of one graph loses the others', async () => {
    const wrong = (): GraphStore => {
      const graphs = new Map<string, DependencyGraph>();
      return {
        put: async (graph) => {
          graphs.clear();
          graphs.set(graph.commitSha, graph);
        },
        get: async (sha) => {
          const graph = graphs.get(sha);
          if (graph === undefined)
            throw Object.assign(new Error('gone'), { code: 'GRAPH_NOT_FOUND' });
          return graph;
        },
        has: async (sha) => graphs.has(sha),
        remove: async (sha) => graphs.delete(sha),
      };
    };
    expect((await runStoreConformance(wrong)).length).toBeGreaterThan(0);
  });

  it('fails a store that does not fail for an unknown SHA, and one that shares state', async () => {
    const lenient = (): GraphStore => {
      const inner = createMemoryStore();
      return {
        ...inner,
        get: async (sha) => ((await inner.has(sha)) ? inner.get(sha) : graphOf('base')),
      };
    };
    expect((await runStoreConformance(lenient)).length).toBeGreaterThan(0);

    const shared = createMemoryStore();
    expect((await runStoreConformance(() => shared)).length).toBeGreaterThan(0);
  });
});

describe('the testing entry point', () => {
  const runner = fileURLToPath(new URL('../../../apps/runner/package.json', import.meta.url));
  const fromRunner = createRequire(runner);

  it('is exported as @cs/engine/testing and not from the main entry', () => {
    const path = fromRunner.resolve('@cs/engine/testing').replaceAll('\\', '/');
    expect(path.endsWith('packages/engine/src/testing/index.ts')).toBe(true);
    expect(existsSync(path)).toBe(true);
    expect(fromRunner.resolve('@cs/engine').replaceAll('\\', '/')).toMatch(
      /packages\/engine\/src\/index\.ts$/,
    );
    expect(Object.keys(engine)).not.toContain('runStoreConformance');
    const manifest = JSON.parse(
      readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'),
    );
    expect(manifest.exports['./testing']).toBe('./src/testing/index.ts');
  });

  it('exports the graph and store API from the main entry', () => {
    for (const name of ['assembleIndex', 'buildGraph', 'neighbours', 'createMemoryStore']) {
      expect(Object.keys(engine), name).toContain(name);
    }
  });
});

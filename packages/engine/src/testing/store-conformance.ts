import type { DependencyGraph } from '../graph/graph.ts';
import { neighbours } from '../graph/neighbours.ts';
import type { GraphStore } from '../graph/store.ts';
import {
  SUITE_BASE_SHA as BASE,
  SUITE_HEAD_SHA as HEAD,
  suiteBase,
  suiteHead,
  suiteId,
  suiteReplacement,
} from './fixture.ts';

/*
 * The same fixture queries, run against any `GraphStore`, compared with expected values written by
 * hand. The in-memory store passes it; F17's Neo4j store must too (M04: both versions return the
 * same neighbours). It imports no test framework: it returns what failed.
 */

type Make = () => GraphStore | Promise<GraphStore>;

function ensure(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

const walk = (graph: DependencyGraph, name: string, direction: 'incoming' | 'outgoing' | 'both') =>
  neighbours(graph, suiteId(graph.commitSha, name), { direction, maxDepth: 10 })
    .nodes.map((n) => `${n.distance}:${n.entity.name}`)
    .join(',');

async function codeOf(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    return (error as { code?: string }).code ?? 'NO_CODE';
  }
}

const scenarios: [string, (make: Make) => Promise<void>][] = [
  [
    'put, get and has',
    async (make) => {
      const store = await make();
      await store.put(suiteBase());
      await store.put(suiteHead());
      ensure((await store.get(BASE)).commitSha === BASE, 'get returns the graph of that SHA');
      ensure((await store.get(HEAD)).commitSha === HEAD, 'get returns the graph of that SHA');
      ensure((await store.get(BASE)).nodes.length === 3, 'the base graph has 3 nodes');
      ensure(await store.has(BASE), 'has is true for a held SHA');
      ensure(!(await store.has('e'.repeat(40))), 'has is false for an unknown SHA');
    },
  ],
  [
    'neighbours and edge lists',
    async (make) => {
      const store = await make();
      await store.put(suiteBase());
      await store.put(suiteHead());
      const base = await store.get(BASE);
      ensure(
        walk(base, 'c', 'incoming') === '0:c,1:b,2:a',
        `incoming from c: ${walk(base, 'c', 'incoming')}`,
      );
      ensure(
        walk(base, 'a', 'outgoing') === '0:a,1:b,2:c',
        `outgoing from a: ${walk(base, 'a', 'outgoing')}`,
      );
      ensure(
        walk(base, 'c', 'outgoing') === '0:c',
        `outgoing from c: ${walk(base, 'c', 'outgoing')}`,
      );
      ensure(walk(base, 'b', 'both') === '0:b,1:a,1:c', `both from b: ${walk(base, 'b', 'both')}`);
      const c = suiteId(BASE, 'c');
      ensure(base.incoming(c).length === 1, 'c has one incoming edge');
      ensure(
        base.incoming(c)[0]?.sourceId === suiteId(BASE, 'b'),
        'the incoming edge of c comes from b',
      );
      ensure(base.outgoing(c).length === 0, 'c has no outgoing edge');
      const head = await store.get(HEAD);
      ensure(
        walk(head, 'b', 'incoming') === '0:b,1:a',
        `incoming from b in head: ${walk(head, 'b', 'incoming')}`,
      );
      ensure(head.node(suiteId(HEAD, 'c')) === undefined, 'head has no c');
      ensure(head.node(suiteId(BASE, 'a')) === undefined, 'head holds no node of base');
    },
  ],
  [
    'unknown SHA',
    async (make) => {
      const store = await make();
      await store.put(suiteBase());
      ensure(
        (await codeOf(store.get(HEAD))) === 'GRAPH_NOT_FOUND',
        'get of an unknown SHA fails with GRAPH_NOT_FOUND',
      );
      ensure(!(await store.remove(HEAD)), 'remove of an unknown SHA resolves to false');
    },
  ],
  [
    'put replaces one SHA and leaves the other',
    async (make) => {
      const store = await make();
      await store.put(suiteBase());
      await store.put(suiteHead());
      await store.put(suiteReplacement());
      ensure((await store.get(BASE)).nodes.length === 1, 'put of a held SHA replaces its graph');
      const head = await store.get(HEAD);
      ensure(
        head.nodes.length === 2 && walk(head, 'b', 'incoming') === '0:b,1:a',
        'the other graph is unchanged',
      );
    },
  ],
  [
    'remove',
    async (make) => {
      const store = await make();
      await store.put(suiteBase());
      await store.put(suiteHead());
      ensure(await store.remove(BASE), 'remove of a held SHA resolves to true');
      ensure(!(await store.has(BASE)), 'the removed graph is gone');
      ensure(
        (await codeOf(store.get(BASE))) === 'GRAPH_NOT_FOUND',
        'get after remove fails with GRAPH_NOT_FOUND',
      );
      ensure(await store.has(HEAD), 'the other graph stays');
      ensure((await store.get(HEAD)).nodes.length === 2, 'the other graph still answers');
    },
  ],
  [
    'two stores are independent',
    async (make) => {
      const one = await make();
      const two = await make();
      await one.put(suiteBase());
      ensure(!(await two.has(BASE)), 'a graph put in one store is not in another');
      await two.put(suiteHead());
      await one.remove(BASE);
      ensure(await two.has(HEAD), 'remove in one store does not touch another');
    },
  ],
];

/** Runs every scenario on stores made by `make`. An empty list means the store passed. */
export async function runStoreConformance(make: Make): Promise<string[]> {
  const failures: string[] = [];
  for (const [name, run] of scenarios) {
    try {
      await run(make);
    } catch (error) {
      failures.push(`${name}: ${(error as Error).message}`);
    }
  }
  return failures;
}

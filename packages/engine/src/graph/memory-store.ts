import { ChangeScopeError } from '@cs/contracts';
import { type DependencyGraph, GRAPH_NOT_FOUND } from './graph.ts';
import type { GraphStore } from './store.ts';

/** Holds finished graphs only: a `DependencyGraph` exists only when its build succeeded. */
export function createMemoryStore(): GraphStore {
  const graphs = new Map<string, DependencyGraph>();
  return {
    put: async (graph) => {
      graphs.set(graph.commitSha, graph);
    },
    get: async (commitSha) => {
      const graph = graphs.get(commitSha);
      if (graph === undefined) {
        throw new ChangeScopeError(GRAPH_NOT_FOUND, 'No graph is held for the given commit.');
      }
      return graph;
    },
    has: async (commitSha) => graphs.has(commitSha),
    remove: async (commitSha) => graphs.delete(commitSha),
  };
}

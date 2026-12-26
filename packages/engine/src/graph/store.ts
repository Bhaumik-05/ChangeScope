import type { DependencyGraph } from './graph.ts';

/**
 * The graphs of one repository, one for each commit SHA (FR-15). A store knows nothing of
 * repository identifiers or engine versions: the hosted layer keeps one store per repository and
 * decides what to do with a graph of another engine version (ADR 0003).
 */
export interface GraphStore {
  /** Replaces the graph held for the same commit SHA in one step. */
  put(graph: DependencyGraph): Promise<void>;
  /** Fails with `GRAPH_NOT_FOUND` for an unknown SHA. */
  get(commitSha: string): Promise<DependencyGraph>;
  has(commitSha: string): Promise<boolean>;
  /** Resolves to whether a graph was held. */
  remove(commitSha: string): Promise<boolean>;
}

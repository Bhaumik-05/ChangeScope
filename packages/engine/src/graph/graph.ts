import type { Dependency, Entity, Layer, RepositoryIndex } from '@cs/contracts';

/** Error codes of the graph (F05). The message names the cause and holds no path or source text. */
export const ENTITY_NOT_FOUND = 'ENTITY_NOT_FOUND';
export const GRAPH_NOT_FOUND = 'GRAPH_NOT_FOUND';

/** One entity of one revision. */
export interface GraphNode {
  readonly id: string;
  readonly entity: Entity;
}

/**
 * The dependency graph of one revision (FR-14). Edges point from consumer to what it uses and are
 * only `resolved` or `inferred`: an unresolved reference is never an edge. The graph never changes
 * after it is built.
 */
export interface DependencyGraph {
  readonly commitSha: string;
  readonly engineVersion: string;
  /** The index this graph was built from. */
  readonly index: RepositoryIndex;
  readonly files: RepositoryIndex['files'];
  readonly unresolvedReferences: RepositoryIndex['unresolvedReferences'];
  readonly diagnostics: RepositoryIndex['diagnostics'];
  readonly externalCallCount: number;
  /** In `id` order. */
  readonly nodes: readonly GraphNode[];
  /** By source, type, target. */
  readonly edges: readonly Dependency[];

  node(id: string): GraphNode | undefined;
  /** A key is unique within one revision. */
  nodeByKey(key: string): GraphNode | undefined;
  /** Edges that leave `id`, by type and then the `id` of the target. Fails with `ENTITY_NOT_FOUND`. */
  outgoing(id: string): readonly Dependency[];
  /** Edges that reach `id`, by type and then the `id` of the source. Fails with `ENTITY_NOT_FOUND`. */
  incoming(id: string): readonly Dependency[];
  /** Containment is navigation only and creates no edge. These are in `id` order. */
  inFile(path: string): readonly Entity[];
  inPackage(packagePath: string): readonly Entity[];
  inLayer(layer: Layer): readonly Entity[];
}

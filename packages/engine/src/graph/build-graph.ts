import {
  ChangeScopeError,
  type Dependency,
  type Entity,
  type RepositoryIndex,
} from '@cs/contracts';
import { type DependencyGraph, ENTITY_NOT_FOUND, type GraphNode } from './graph.ts';

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
}

/** A list of the entities that share one value, each in `id` order. */
function groupBy(nodes: readonly GraphNode[], by: (entity: Entity) => string) {
  const groups = new Map<string, Entity[]>();
  for (const { entity } of nodes) {
    const group = groups.get(by(entity));
    if (group === undefined) groups.set(by(entity), [entity]);
    else group.push(entity);
  }
  for (const group of groups.values()) Object.freeze(group);
  return groups;
}

/**
 * Builds the graph of one revision from an assembled index. The graph holds its own frozen copy of
 * the index, so a later change to the argument does not reach it.
 */
export function buildGraph(source: RepositoryIndex): DependencyGraph {
  const index = deepFreeze(structuredClone(source));
  const nodes = Object.freeze(
    index.entities
      .map((entity): GraphNode => Object.freeze({ id: entity.id, entity }))
      .sort((a, b) => compare(a.id, b.id)),
  );
  const edges = Object.freeze(
    [...index.dependencies].sort(
      (a, b) =>
        compare(a.sourceId, b.sourceId) ||
        compare(a.type, b.type) ||
        compare(a.targetId, b.targetId),
    ),
  );

  const byId = new Map(nodes.map((node) => [node.id, node]));
  const out = new Map<string, Dependency[]>(nodes.map((node) => [node.id, []]));
  const inc = new Map<string, Dependency[]>(nodes.map((node) => [node.id, []]));
  for (const edge of edges) {
    out.get(edge.sourceId)?.push(edge);
    inc.get(edge.targetId)?.push(edge);
  }
  for (const list of out.values()) {
    list.sort((a, b) => compare(a.type, b.type) || compare(a.targetId, b.targetId));
    Object.freeze(list);
  }
  for (const list of inc.values()) {
    list.sort((a, b) => compare(a.type, b.type) || compare(a.sourceId, b.sourceId));
    Object.freeze(list);
  }

  const byKey = new Map(nodes.map((node) => [node.entity.key, node]));
  const byPath = groupBy(nodes, (e) => e.path);
  const byPackage = groupBy(nodes, (e) => e.package);
  const byLayer = groupBy(nodes, (e) => e.layer);

  const edgesOf = (lists: Map<string, readonly Dependency[]>, id: string) => {
    const list = lists.get(id);
    if (list === undefined) {
      throw new ChangeScopeError(ENTITY_NOT_FOUND, 'No entity of this graph has the given id.');
    }
    return list;
  };

  return Object.freeze({
    commitSha: index.commitSha,
    engineVersion: index.engineVersion,
    index,
    files: index.files,
    unresolvedReferences: index.unresolvedReferences,
    diagnostics: index.diagnostics,
    externalCallCount: index.externalCallCount,
    nodes,
    edges,
    node: (id: string) => byId.get(id),
    nodeByKey: (key: string) => byKey.get(key),
    outgoing: (id: string) => edgesOf(out, id),
    incoming: (id: string) => edgesOf(inc, id),
    inFile: (path: string) => byPath.get(path) ?? [],
    inPackage: (packagePath: string) => byPackage.get(packagePath) ?? [],
    inLayer: (layer: string) => byLayer.get(layer) ?? [],
  });
}

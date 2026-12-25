import { ChangeScopeError, type Dependency, type Entity, type Layer } from '@cs/contracts';
import { type DependencyGraph, ENTITY_NOT_FOUND } from './graph.ts';

export type Direction = 'incoming' | 'outgoing' | 'both';
/** A limit that lowered a request, or that cut the result. */
export type LimitReason = 'DEPTH' | 'NODES';

export interface NeighbourLimits {
  maxDepth: number;
  maxNodes: number;
}

/** The SRS §5.1 values for a graph response (NFR-03). */
export const DEFAULT_LIMITS: Readonly<NeighbourLimits> = Object.freeze({
  maxDepth: 10,
  maxNodes: 300,
});
const DEFAULT_REQUEST: Readonly<NeighbourLimits> = Object.freeze({ maxDepth: 1, maxNodes: 300 });

export interface NeighbourOptions {
  direction: Direction;
  /** Default 1. Depth 3 returns distances 0 to 3. */
  maxDepth?: number;
  /** Default 300. Counts every returned node, including the start entity. */
  maxNodes?: number;
  /** Only these layers are returned or walked through. The start entity is always returned. */
  layers?: ReadonlySet<Layer> | readonly Layer[];
  /** What a request is lowered to. Default depth 10 and 300 nodes. */
  limits?: Partial<NeighbourLimits>;
}

export interface NeighbourNode {
  readonly id: string;
  readonly entity: Entity;
  readonly distance: number;
}

export interface NeighbourResult {
  readonly start: string;
  /** By distance, then `id`. */
  readonly nodes: readonly NeighbourNode[];
  /** Every edge whose two ends are returned, in edge sort order. */
  readonly edges: readonly Dependency[];
  /** The limits that lowered the request. */
  readonly limitsApplied: readonly LimitReason[];
  /** The limits that left something out. Empty when nothing was left out. */
  readonly truncated: readonly LimitReason[];
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * A breadth-first walk from one entity (NFR-03). It is a plain walk: it does not skip edges from
 * test files, does not propagate `inferred` along a path and does not collapse paths. Within one
 * distance nodes are taken in `id` order, so a cut is the same every time.
 */
export function neighbours(
  graph: DependencyGraph,
  startId: string,
  options: NeighbourOptions,
): NeighbourResult {
  const startNode = graph.node(startId);
  if (startNode === undefined) {
    throw new ChangeScopeError(ENTITY_NOT_FOUND, 'No entity of this graph has the given id.');
  }

  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  const requestedDepth = options.maxDepth ?? DEFAULT_REQUEST.maxDepth;
  const requestedNodes = options.maxNodes ?? DEFAULT_REQUEST.maxNodes;
  const maxDepth = Math.min(requestedDepth, limits.maxDepth);
  const maxNodes = Math.min(requestedNodes, limits.maxNodes);
  const limitsApplied: LimitReason[] = [];
  if (requestedDepth > limits.maxDepth) limitsApplied.push('DEPTH');
  if (requestedNodes > limits.maxNodes) limitsApplied.push('NODES');

  const layers = options.layers === undefined ? undefined : new Set(options.layers);
  const { direction } = options;
  const next = (id: string): string[] => {
    const ids: string[] = [];
    if (direction !== 'incoming') for (const e of graph.outgoing(id)) ids.push(e.targetId);
    if (direction !== 'outgoing') for (const e of graph.incoming(id)) ids.push(e.sourceId);
    return ids;
  };

  // Walk one distance further than asked: a node there means the depth cut something off. A node
  // removed by the layer filter is never added, so it is never "left out".
  const distance = new Map<string, number>([[startId, 0]]);
  let level = [startId];
  for (let d = 1; d <= maxDepth + 1 && level.length > 0; d += 1) {
    const found = new Set<string>();
    for (const id of level) {
      for (const other of next(id)) {
        if (distance.has(other)) continue;
        const entity = graph.node(other)?.entity;
        if (entity === undefined || (layers !== undefined && !layers.has(entity.layer))) continue;
        found.add(other);
      }
    }
    level = [...found].sort(compare);
    for (const id of level) distance.set(id, d);
  }

  const ordered = [...distance].sort(([a, da], [b, db]) => da - db || compare(a, b));
  const within = ordered.filter(([, d]) => d <= maxDepth);
  const kept = within.slice(0, maxNodes);
  const truncated: LimitReason[] = [];
  if (ordered.length > within.length) truncated.push('DEPTH');
  if (within.length > kept.length) truncated.push('NODES');

  const returned = new Set(kept.map(([id]) => id));
  const edges = [...returned]
    .sort(compare)
    .flatMap((id) => graph.outgoing(id).filter((e) => returned.has(e.targetId)));

  return Object.freeze({
    start: startId,
    nodes: kept.map(([id, d]) =>
      Object.freeze({ id, entity: (graph.node(id) as { entity: Entity }).entity, distance: d }),
    ),
    edges,
    limitsApplied,
    truncated,
  });
}

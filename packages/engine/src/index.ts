export { type ChangedFile, type DiffResult, type Hunk, readDiff } from './git/diff.ts';
export { resolveCommit } from './git/resolve.ts';
export { type Revisions, resolveRevisions } from './git/revisions.ts';
export { readSnapshot } from './git/snapshot.ts';
export { buildGraph } from './graph/build-graph.ts';
export type { DependencyGraph, GraphNode } from './graph/graph.ts';
export { createMemoryStore } from './graph/memory-store.ts';
export type {
  Direction,
  LimitReason,
  NeighbourLimits,
  NeighbourNode,
  NeighbourOptions,
  NeighbourResult,
} from './graph/neighbours.ts';
export { neighbours } from './graph/neighbours.ts';
export type { GraphStore } from './graph/store.ts';
export { enclosingEntity, type Position } from './parse/enclosing.ts';
export { parseSources } from './parse/parse-sources.ts';
export type * from './parse/types.ts';
export { assembleIndex } from './pipelines/assemble-index.ts';
export { indexRepository } from './pipelines/index-repository.ts';
export { runIndexing } from './pipelines/run-indexing.ts';
export type {
  ConfigFile,
  IndexRequest,
  ParseResult,
  Resolver,
  ResolverInput,
  ResolverOutput,
  SnapshotResult,
  Stages,
} from './pipelines/stages.ts';
export { ENGINE_VERSION } from './version.ts';

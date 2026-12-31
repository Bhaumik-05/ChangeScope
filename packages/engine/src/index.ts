export { detectChanges } from './change/detect-changes.ts';
export { pairedEvidence } from './change/evidence.ts';
export type { ChangeEvidence, ChangeInput, ChangeResult } from './change/types.ts';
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
export { analyzeImpact } from './impact/analyze-impact.ts';
export type {
  AffectedEntity,
  ImpactInput,
  ImpactLimits,
  ImpactResult,
  Reach,
} from './impact/types.ts';
export { enclosingEntity, type Position } from './parse/enclosing.ts';
export { parseSources } from './parse/parse-sources.ts';
export type * from './parse/types.ts';
export { analyzeRevisions } from './pipelines/analyze-revisions.ts';
export { assembleIndex } from './pipelines/assemble-index.ts';
export { assembleReport } from './pipelines/assemble-report.ts';
export { type Comparison, compareRevisions } from './pipelines/compare-revisions.ts';
export { indexRepository, indexRevision } from './pipelines/index-repository.ts';
export { runIndexing } from './pipelines/run-indexing.ts';
export type {
  ConfigFile,
  IndexedRevision,
  IndexRequest,
  ParseResult,
  Resolver,
  ResolverInput,
  ResolverOutput,
  SnapshotResult,
  Stages,
} from './pipelines/stages.ts';
export { ENGINE_VERSION } from './version.ts';

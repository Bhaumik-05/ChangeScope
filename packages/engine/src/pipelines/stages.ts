import type {
  Dependency,
  Entity,
  Layer,
  Limitation,
  SourceFile,
  UnresolvedReference,
} from '@cs/contracts';

/*
 * What the stages of indexing hand to each other (F05 spec, "What F05 expects from other features").
 * These are engine-internal types, not contracts. F02, F03 and F04 must match them.
 */

/** Codes F05 introduces. The first three are errors, the last is a limitation. */
export const INVALID_STAGE_OUTPUT = 'INVALID_STAGE_OUTPUT';
export const ENTITY_NOT_FOUND = 'ENTITY_NOT_FOUND';
export const GRAPH_NOT_FOUND = 'GRAPH_NOT_FOUND';
export const DANGLING_DEPENDENCY = 'DANGLING_DEPENDENCY';

/** A file the parser will read. Its text is given to the parser and never reaches the index. */
export interface ParsableFile {
  path: string;
  package: string;
  layer: Layer;
  fileType: string;
  text: string;
}

/** The result of F02 for one revision. */
export interface SnapshotResult {
  commitSha: string;
  /** Every file of the tree; skipped ones carry `skipReason`. */
  files: SourceFile[];
  parsable: ParsableFile[];
  packages: { path: string; layer: Layer }[];
  limitations: Limitation[];
}

/** The result of F03. `records` is passed on to the resolvers and never read by F05. */
export interface ParseResult {
  entities: Entity[];
  limitations: Limitation[];
  records: unknown;
}

/** The result of one resolver. A resolver that adds entities lists them in `entities`. */
export interface ResolverOutput {
  entities?: Entity[];
  dependencies: Dependency[];
  unresolvedReferences: UnresolvedReference[];
  externalCallCount: number;
  limitations: Limitation[];
}

/** What `assembleIndex` takes: the outputs of the stages for one revision. */
export interface StageResults {
  snapshot: SnapshotResult;
  parse: ParseResult;
  resolvers: readonly ResolverOutput[];
}

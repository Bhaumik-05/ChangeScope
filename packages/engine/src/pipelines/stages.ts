import type {
  Dependency,
  Entity,
  Layer,
  Limitation,
  Range,
  RepositoryIndex,
  SourceFile,
  TestFile,
  UnresolvedReference,
} from '@cs/contracts';
import type { ParsedFile, ParsedSources } from '../parse/types.ts';

/*
 * What the stages of indexing hand to each other (F05 spec, "What F05 expects from other features").
 * These are engine-internal types, not contracts. F02, F03 and F04 must match them.
 */

/** Codes of the stages. `ENTITY_NOT_FOUND` and `GRAPH_NOT_FOUND` are in `graph/graph.ts`. */
export const INVALID_STAGE_OUTPUT = 'INVALID_STAGE_OUTPUT';
export const DANGLING_DEPENDENCY = 'DANGLING_DEPENDENCY';

/** A file the parser will read. Its text is given to the parser and never reaches the index. */
export interface ParsableFile {
  path: string;
  package: string;
  layer: Layer;
  fileType: string;
  text: string;
}

/** A file whose text the resolvers read, such as `tsconfig.json`. The text never reaches the index. */
export interface ConfigFile {
  path: string;
  text: string;
}

/** The result of F02 for one revision. */
export interface SnapshotResult {
  commitSha: string;
  /** Every file of the tree; skipped ones carry `skipReason`. */
  files: SourceFile[];
  parsable: ParsableFile[];
  packages: { folder: string; layer: Layer }[];
  /** The Jest and Vitest test files (F09). They reach the report, not the index. */
  testFiles: TestFile[];
  configFiles: ConfigFile[];
  limitations: Limitation[];
}

/**
 * The result of F03. `files`, the records of each parsed file, are passed on to the resolvers and
 * never read by F05.
 */
export type ParseResult = ParsedSources;

/** One use in the evidence of a link. */
export interface UseOfLink extends Pick<Dependency, 'sourceId' | 'targetId' | 'type'> {
  range: Range;
}

/**
 * What a resolver changes in the results of the stages before it, because it can say more (F11).
 * Ids are those before the edits. `applyEdits` applies them after the resolver.
 */
export interface Edits {
  /** Entities put in the place of others. Every link and reference then names the new one. */
  entities: readonly { id: string; by: Entity }[];
  /** Uses taken out of the evidence of their links. A link without evidence is removed. */
  evidence: readonly UseOfLink[];
  /** Unresolved references to remove. */
  unresolvedReferences: readonly Pick<UnresolvedReference, 'sourceId' | 'reason' | 'range'>[];
  /** The names and additions of files that were read again, with the ids after the edits. */
  files?: readonly Required<Pick<ParsedFile, 'path' | 'names' | 'additions'>>[];
}

/** The result of one resolver. A resolver that adds entities lists them in `entities`. */
export interface ResolverOutput {
  entities?: Entity[];
  dependencies: Dependency[];
  unresolvedReferences: UnresolvedReference[];
  externalCallCount: number;
  limitations: Limitation[];
  edits?: Edits;
  /**
   * The files that each of these entities was found in, by entity ID, when that is not told by its
   * path. Without one of them read, nothing is known of a change of the entity (F11).
   */
  foundIn?: ReadonlyMap<string, ReadonlySet<string>>;
  /**
   * Set when nothing of this run is to be used, because a file that the resolvers share has to be
   * left out: they all run again, from the first.
   */
  runAgain?: boolean;
}

/** What `assembleIndex` takes: the outputs of the stages for one revision. */
export interface StageResults {
  snapshot: SnapshotResult;
  parse: ParseResult;
  resolvers: readonly ResolverOutput[];
}

/**
 * One revision with what a comparison needs beside its index (F06). The records and the texts stay
 * in memory: neither reaches an index or a report.
 */
export interface IndexedRevision {
  index: RepositoryIndex;
  /** The records of each parsed file. */
  parsed: readonly ParsedFile[];
  /** The text of each parsable file, by path. */
  texts: ReadonlyMap<string, string>;
  testFiles: readonly TestFile[];
  /** That of the resolvers together. */
  foundIn?: ReadonlyMap<string, ReadonlySet<string>>;
}

/** What a run is asked for: a repository and a ref (or commit SHA). Nothing else (FR-16). */
export interface IndexRequest {
  repositoryPath: string;
  ref: string;
}

/** What a resolver is given: the snapshot, the parse result and the outputs of earlier resolvers. */
export interface ResolverInput {
  snapshot: SnapshotResult;
  parse: ParseResult;
  earlier: readonly ResolverOutput[];
}

export type Resolver = (input: ResolverInput) => ResolverOutput;

/**
 * The stages of indexing, passed in so a run is tested without Git or a parser. The resolvers are
 * in the fixed order of `pipeline.md`: JS/TS, styles, Express, HTTP clients, MongoDB.
 */
export interface Stages {
  /** May return a promise: reading from Git and loading the grammars are asynchronous. */
  snapshot: (request: IndexRequest) => SnapshotResult | Promise<SnapshotResult>;
  /** `parseSources` is asynchronous. */
  parse: (snapshot: SnapshotResult) => Promise<ParseResult>;
  resolvers: Resolver[];
}

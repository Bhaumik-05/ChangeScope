import type { ChangedEntity, Limitation } from '@cs/contracts';
import type { DiffResult } from '../git/diff.ts';
import type { IndexedRevision } from '../pipelines/stages.ts';

/** What kind of change an entity has (FR-19). The list is closed. */
export type DetailKind =
  | 'signature'
  | 'body'
  | 'markup'
  | 'component-use'
  | 'declaration'
  | 'imports'
  | 'exports'
  | 'member'
  | 'resource-links'
  | 'style'
  | 'rule-order'
  | 'renamed'
  | 'route'
  | 'schema'
  | 'data-access';

/** Why a file is reported as modified without knowing what changed in it. */
export type FallbackReason = 'not-analyzed' | 'syntax-error';

/** The effective base, the head and the Git difference between them. */
export interface ChangeInput {
  base: IndexedRevision;
  head: IndexedRevision;
  diff: DiffResult;
}

/**
 * The source text of a changed entity on each side, absent where there is no such side (FR-19). It
 * is kept apart from `ChangeResult`, so that no text reaches what is written from that (NFR-02).
 */
export interface ChangeEvidence {
  baseId?: string;
  headId?: string;
  base?: string;
  head?: string;
}

export interface ChangeResult {
  /** Sorted by `key`, `changeKind`, `baseId` and `headId`. */
  changedEntities: ChangedEntity[];
  limitations: Limitation[];
  /**
   * The hashes that entities were matched by, by ID, where they are not those of the index: in a
   * script that was renamed to another grammar. Absent when there are none.
   */
  matchedHashes?: ReadonlyMap<string, string>;
}

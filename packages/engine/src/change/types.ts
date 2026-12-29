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

/** The effective base, the head and the Git difference between them. */
export interface ChangeInput {
  base: IndexedRevision;
  head: IndexedRevision;
  diff: DiffResult;
}

export interface ChangeResult {
  /** Sorted by `key`, `changeKind`, `baseId` and `headId`. */
  changedEntities: ChangedEntity[];
  limitations: Limitation[];
}

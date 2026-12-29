import type { Entity, EntityKind } from '@cs/contracts';
import type { CallableParts, EntityParts, FileParts } from '../parse/parts.ts';
import type { ExportRecord, ImportRecord, ParsedFile } from '../parse/types.ts';
import type { DetailKind } from './types.ts';

/** The kinds that are explained by their hash alone, each with its detail kind. */
const detailOfKind: Partial<Record<EntityKind, DetailKind>> = {
  selector: 'style',
  'style-rule': 'style',
  endpoint: 'route',
  schema: 'schema',
  model: 'data-access',
  collection: 'data-access',
};

/**
 * The detail kinds of an entity that was added or deleted: none, except for the routes and schemas
 * that the scoring rules count (SRS §3.6).
 */
export function oneSidedDetails({ kind }: Entity): DetailKind[] {
  return kind === 'endpoint' ? ['route'] : kind === 'schema' ? ['schema'] : [];
}

/** What differs between the parts of a function: its signature, its body and its JSX. */
function callableDetails(base: CallableParts, head: CallableParts): DetailKind[] {
  const kinds: DetailKind[] = [];
  // A default that was added or removed changes the signature; its value is then not compared.
  const sameDefaults = base.defaults.length === head.defaults.length;
  if (base.signature !== head.signature) kinds.push('signature');
  if (
    base.body !== head.body ||
    (sameDefaults && base.defaults.some((value, i) => value !== head.defaults[i]))
  ) {
    kinds.push('body');
  }
  if (base.markup !== head.markup || (sameDefaults && base.defaultMarkup !== head.defaultMarkup)) {
    kinds.push('markup');
  }
  return kinds;
}

/**
 * The detail kinds of a modified entity other than a file or document (FR-19), sorted. Without the
 * parts of both sides, only a change of `exported` can be told for the entities of a script.
 */
export function entityDetails(
  base: Entity,
  head: Entity,
  baseParts: EntityParts | undefined,
  headParts: EntityParts | undefined,
): DetailKind[] {
  const exportsDiffer = base.exported !== head.exported;
  const kinds: DetailKind[] = exportsDiffer ? ['exports'] : [];
  if (base.contentHash === head.contentHash) return kinds;
  const ofKind = detailOfKind[head.kind];
  if (ofKind) return [...kinds, ofKind].sort();
  if (!baseParts || !headParts) return kinds;

  const sameOwn = baseParts.own === headParts.own;
  if (baseParts.callable && headParts.callable) {
    const found = callableDetails(baseParts.callable, headParts.callable);
    kinds.push(...found);
    // The last resort: `async`, a decorator, or the form of the export.
    if (found.length === 0 && !(exportsDiffer && sameOwn)) kinds.push('declaration');
  } else {
    // Only the keyword was added or removed, also when an export list takes its place.
    const keywordAlone =
      sameOwn && (baseParts.exportedAs === 'nothing') !== (headParts.exportedAs === 'nothing');
    if (!keywordAlone) kinds.push('declaration');
  }
  return kinds.sort();
}

/** What a file or document is explained by: its records and its parts. */
export interface FileContent {
  records: ParsedFile | undefined;
  parts: FileParts | undefined;
}

/** Whether two lists hold the same records, wherever and in whatever order they are written. */
function sameRecords(
  base: readonly (ImportRecord | ExportRecord)[] = [],
  head: readonly (ImportRecord | ExportRecord)[] = [],
): boolean {
  const written = (records: readonly (ImportRecord | ExportRecord)[]) =>
    JSON.stringify(records.map(({ range, ...record }) => JSON.stringify(record)).sort());
  return written(base) === written(head);
}

/** What differs between two versions of a file or document whose own hashes differ. */
function contentDetails(head: Entity, before: FileContent, after: FileContent): DetailKind[] {
  const kinds: DetailKind[] = [];
  const [from, to] = [before.parts, after.parts];
  if (from?.document && to?.document) {
    if (from.document.markup !== to.document.markup) kinds.push('markup');
    if (JSON.stringify(from.document.addresses) !== JSON.stringify(to.document.addresses)) {
      kinds.push('resource-links');
    }
  } else if (from?.body !== undefined && to?.body !== undefined) {
    if (from.body !== to.body) kinds.push('body');
    if (!sameRecords(before.records?.imports, after.records?.imports)) kinds.push('imports');
    if (!sameRecords(before.records?.exports, after.records?.exports)) kinds.push('exports');
  }
  // Such as two imports in another order.
  if (kinds.length === 0) kinds.push(head.kind === 'document' ? 'markup' : 'body');
  return kinds;
}

/**
 * The detail kinds of a modified file or document (FR-19), sorted. The records also hold what is
 * written inside its entities, so they count only when the file's own hash differs.
 */
export function fileDetails(
  base: Entity,
  head: Entity,
  contentOf: (side: 'base' | 'head') => FileContent,
): DetailKind[] {
  // A file is matched with another path only when the diff reports it as renamed.
  const kinds: DetailKind[] = base.path === head.path ? [] : ['renamed'];
  if (base.contentHash !== head.contentHash) {
    kinds.push(...contentDetails(head, contentOf('base'), contentOf('head')));
  }
  return kinds.sort();
}

import type { Entity } from '@cs/contracts';
import type { CallableParts, EntityParts } from '../parse/parts.ts';
import type { DetailKind } from './types.ts';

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
 * The detail kinds of a modified entity of a script (FR-19), sorted. Without the parts of both
 * sides, only a change of `exported` can be told.
 */
export function entityDetails(
  base: Entity,
  head: Entity,
  baseParts: EntityParts | undefined,
  headParts: EntityParts | undefined,
): DetailKind[] {
  const exportsDiffer = base.exported !== head.exported;
  const kinds: DetailKind[] = exportsDiffer ? ['exports'] : [];
  if (base.contentHash === head.contentHash || !baseParts || !headParts) return kinds;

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

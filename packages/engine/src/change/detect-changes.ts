import type { ChangedEntity } from '@cs/contracts';
import { compare } from '../order.ts';
import { type EntityPair, matchEntities } from './match.ts';
import type { ChangeInput, ChangeResult } from './types.ts';

/** What changed in one pair, or `undefined`. A different range, package or layer is no change. */
function changeOf({ base, head }: EntityPair): ChangedEntity | undefined {
  if (base === undefined) {
    return {
      key: head.key,
      changeKind: 'added',
      detailKinds: [],
      headId: head.id,
      headRange: head.range,
    };
  }
  if (head === undefined) {
    return {
      key: base.key,
      changeKind: 'deleted',
      detailKinds: [],
      baseId: base.id,
      baseRange: base.range,
    };
  }
  if (base.contentHash === head.contentHash && base.exported === head.exported) return undefined;
  return {
    key: head.key,
    changeKind: 'modified',
    detailKinds: [],
    baseId: base.id,
    headId: head.id,
    baseRange: base.range,
    headRange: head.range,
  };
}

function compareChanges(a: ChangedEntity, b: ChangedEntity): number {
  return (
    compare(a.key, b.key) ||
    compare(a.changeKind, b.changeKind) ||
    compare(a.baseId ?? '', b.baseId ?? '') ||
    compare(a.headId ?? '', b.headId ?? '')
  );
}

/** The entities that were added, modified or deleted between two indexed revisions (FR-18). */
export async function detectChanges({ base, head }: ChangeInput): Promise<ChangeResult> {
  const changedEntities = matchEntities(base.index.entities, head.index.entities)
    .map(changeOf)
    .filter((change) => change !== undefined)
    .sort(compareChanges);
  return { changedEntities, limitations: [] };
}

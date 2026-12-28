import type { ChangedEntity } from '@cs/contracts';
import { compare } from '../order.ts';
import { type EntityPair, isWholeFile, matchEntities, renamedPaths } from './match.ts';
import type { ChangeInput, ChangeResult } from './types.ts';

/**
 * Head minus base. An entity that does not exist on one side counts as 0 there. One that exists
 * without a complexity gives no difference.
 */
function complexityChange({ base, head }: EntityPair): { complexityChange?: number } {
  const before = base === undefined ? 0 : base.complexity;
  const after = head === undefined ? 0 : head.complexity;
  return before === undefined || after === undefined ? {} : { complexityChange: after - before };
}

/** What changed in one pair, or `undefined`. A different range, package or layer is no change. */
function changeOf(pair: EntityPair): ChangedEntity | undefined {
  const { base, head } = pair;
  if (base === undefined) {
    return {
      key: head.key,
      changeKind: 'added',
      detailKinds: [],
      headId: head.id,
      headRange: head.range,
      ...complexityChange(pair),
    };
  }
  if (head === undefined) {
    return {
      key: base.key,
      changeKind: 'deleted',
      detailKinds: [],
      baseId: base.id,
      baseRange: base.range,
      ...complexityChange(pair),
    };
  }
  // The entities in a renamed file do not change by it.
  const renamed = isWholeFile(head) && base.path !== head.path;
  if (!renamed && base.contentHash === head.contentHash && base.exported === head.exported) {
    return undefined;
  }
  return {
    key: head.key,
    changeKind: 'modified',
    detailKinds: [],
    baseId: base.id,
    headId: head.id,
    baseRange: base.range,
    headRange: head.range,
    ...complexityChange(pair),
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
export async function detectChanges({ base, head, diff }: ChangeInput): Promise<ChangeResult> {
  const changedEntities = matchEntities(
    base.index.entities,
    head.index.entities,
    renamedPaths(diff.files),
  )
    .map(changeOf)
    .filter((change) => change !== undefined)
    .sort(compareChanges);
  return { changedEntities, limitations: [] };
}

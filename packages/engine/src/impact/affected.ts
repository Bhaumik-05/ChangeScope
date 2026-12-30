import { type Impact, LayerSchema } from '@cs/contracts';
import { matchEntities, renamedPaths } from '../change/match.ts';
import type { ChangeInput } from '../change/types.ts';
import { compare } from '../order.ts';
import type { AffectedEntity } from './types.ts';

/**
 * The distinct entities among the impacts of both revisions (FR-20, FR-21), matched between the two
 * as the change detection does it.
 */
export function combineAffected(
  { base, head, diff }: ChangeInput,
  impacts: readonly Impact[],
): AffectedEntity[] {
  // An ID holds the SHA of its revision, but base and head can be the same commit.
  const reachIn = (revision: Impact['revision']) =>
    new Map(
      impacts
        .filter((impact) => impact.revision === revision)
        .map(({ entityId, distance, inferred }) => [entityId, { distance, inferred }]),
    );
  const [inBase, inHead] = [reachIn('base'), reachIn('head')];

  return matchEntities(base.index.entities, head.index.entities, renamedPaths(diff.files))
    .flatMap((pair): AffectedEntity[] => {
      const before = pair.base && inBase.get(pair.base.id);
      const after = pair.head && inHead.get(pair.head.id);
      if (!before && !after) return [];
      const { key, layer } = pair.head ?? pair.base;
      return [
        {
          key,
          layer,
          ...(pair.base && { baseId: pair.base.id }),
          ...(pair.head && { headId: pair.head.id }),
          ...(before && { base: before }),
          ...(after && { head: after }),
          direct: before?.distance === 1 || after?.distance === 1,
        },
      ];
    })
    .sort(
      (a, b) =>
        LayerSchema.options.indexOf(a.layer) - LayerSchema.options.indexOf(b.layer) ||
        compare(a.key, b.key) ||
        compare(a.baseId ?? '', b.baseId ?? '') ||
        compare(a.headId ?? '', b.headId ?? ''),
    );
}

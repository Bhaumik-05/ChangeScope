import type { ChangedEntity, Revision } from '@cs/contracts';

/** Whether a file or document was renamed and nothing else is known to have changed in it. */
const isOnlyRenamed = ({ detailKinds, fallbackReason }: ChangedEntity) =>
  detailKinds.length === 1 && detailKinds[0] === 'renamed' && fallbackReason === undefined;

/** The changes where impact starts (FR-20): all except a file that was only renamed. */
export const withImpact = (changed: readonly ChangedEntity[]): ChangedEntity[] =>
  changed.filter((each) => !isOnlyRenamed(each));

/** The ID of a changed entity in one revision, absent where it does not exist. */
export const idIn = (revision: Revision, { baseId, headId }: ChangedEntity) =>
  revision === 'base' ? baseId : headId;

/** The entities where impact starts in one revision: each such change that exists in it. */
export const startsIn = (revision: Revision, changed: readonly ChangedEntity[]): string[] =>
  withImpact(changed).flatMap((each) => idIn(revision, each) ?? []);

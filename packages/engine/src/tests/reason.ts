// The sentence that says why a test is recommended (F09 spec, "Recommendations"; FR-25). It holds
// names only, never source text (NFR-02).
import type { ChangeKind, Entity, Revision } from '@cs/contracts';
import { isWholeFile } from '../change/match.ts';
import type { TestLink } from './links.ts';

const verbs: Partial<Record<TestLink['last']['type'], string>> = {
  IMPORTS: 'imports',
  CALLS: 'calls',
  RENDERS: 'renders',
  REQUESTS: 'requests',
};

/** Many files share a name, so a file is named by its path. */
const nameOf = (entity: Entity) => (isWholeFile(entity) ? entity.path : entity.qualifiedName);

/** What makes an entity relevant: its own change, or the changed entities that it depends on. */
export type Cause =
  { changeKind: ChangeKind } | { distance: number; first: Entity; others: number };

function whyOf(cause: Cause): string {
  if ('changeKind' in cause) return `was ${cause.changeKind}`;
  const { distance, first, others } = cause;
  const more = others === 0 ? '' : ` and ${others} other${others === 1 ? '' : 's'}`;
  return `depends on the changed ${nameOf(first)}${more} at distance ${distance}`;
}

/** For a test file that was changed itself. */
export const ownReason = (changeKind: ChangeKind) => `The test file itself was ${changeKind}.`;

export function reasonOf(
  { between, last }: TestLink,
  entity: Entity,
  cause: Cause,
  status: TestLink['status'],
  revision: Revision,
): string {
  // F04 gives JSX in a test file as a reference.
  const verb = last.rule === 'jsx' ? 'renders' : (verbs[last.type] ?? 'uses');
  const where = [
    ...(revision === 'base' ? ['In the base revision'] : []),
    ...(between > 0 ? ['through test code'] : []),
    verb,
  ].join(', ');
  const use = `${where.charAt(0).toUpperCase()}${where.slice(1)}`;
  const inferred = status === 'inferred' ? ' (inferred)' : '';
  return `${use} ${nameOf(entity)}, which ${whyOf(cause)}${inferred}.`;
}

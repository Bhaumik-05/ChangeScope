// The sentence that says why a test is recommended (F09 spec, "Recommendations"; FR-25). It holds
// names only, never source text (NFR-02).
import type { ChangeKind, Dependency, Entity } from '@cs/contracts';
import { isWholeFile } from '../change/match.ts';

const verbs: Partial<Record<Dependency['type'], string>> = {
  IMPORTS: 'Imports',
  CALLS: 'Calls',
  RENDERS: 'Renders',
  REQUESTS: 'Requests',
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

export function reasonOf(
  { type, rule }: Dependency,
  entity: Entity,
  cause: Cause,
  status: Dependency['status'],
): string {
  // F04 gives JSX in a test file as a reference.
  const verb = rule === 'jsx' ? 'Renders' : (verbs[type] ?? 'Uses');
  const inferred = status === 'inferred' ? ' (inferred)' : '';
  return `${verb} ${nameOf(entity)}, which ${whyOf(cause)}${inferred}.`;
}

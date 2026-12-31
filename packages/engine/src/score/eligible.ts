import type { Dependency, RepositoryIndex } from '@cs/contracts';
import { isEligibleSource } from '../impact/eligible.ts';

/** The links that impact follows, by the rule that it uses itself. */
export function eligibleLinks({ entities, dependencies }: RepositoryIndex): Dependency[] {
  const skipped = new Set(
    entities.filter((entity) => !isEligibleSource(entity)).map(({ id }) => id),
  );
  return dependencies.filter(({ sourceId }) => !skipped.has(sourceId));
}

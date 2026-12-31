import type { Dependency, RepositoryIndex } from '@cs/contracts';

/** The links that impact follows (SRS §3.3): all but those from a test file. */
export function eligibleLinks({ entities, dependencies }: RepositoryIndex): Dependency[] {
  const tests = new Set(entities.flatMap(({ id, layer }) => (layer === 'test' ? [id] : [])));
  return dependencies.filter(({ sourceId }) => !tests.has(sourceId));
}

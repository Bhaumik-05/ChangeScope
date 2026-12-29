import type { RepositoryIndex } from '@cs/contracts';
import { isWholeFile } from './match.ts';

/**
 * The files of a revision that were not read fully: those with a syntax error, and those that have
 * no `file` or `document` entity.
 */
export function notFullyRead({ files, entities, diagnostics }: RepositoryIndex): Set<string> {
  const analyzed = new Set(entities.filter(isWholeFile).map(({ path }) => path));
  const paths = files.map(({ path }) => path).filter((path) => !analyzed.has(path));
  for (const { code, path } of diagnostics) {
    if (code === 'PARSE_ERROR' && path !== undefined) paths.push(path);
  }
  return new Set(paths);
}

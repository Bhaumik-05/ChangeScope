import type { RepositoryIndex } from '@cs/contracts';
import { resolveCommit } from '../git/resolve.ts';
import { ENGINE_VERSION } from '../version.ts';

/** Resolves the ref and returns an empty index. F02 replaces the empty part with the real files. */
export function indexRepository(repositoryPath: string, ref: string): RepositoryIndex {
  return {
    commitSha: resolveCommit(repositoryPath, ref),
    engineVersion: ENGINE_VERSION,
    files: [],
    entities: [],
    dependencies: [],
    unresolvedReferences: [],
    externalCallCount: 0,
    diagnostics: [
      {
        code: 'NOT_IMPLEMENTED',
        message: 'Reading the files of a revision is not implemented yet.',
      },
    ],
  };
}

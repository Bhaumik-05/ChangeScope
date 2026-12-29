import type { RepositoryIndex } from '@cs/contracts';
import { readSnapshot } from '../git/snapshot.ts';
import { parseSources } from '../parse/parse-sources.ts';
import { runIndexing, runStages } from './run-indexing.ts';
import type { IndexedRevision, Resolver, Stages } from './stages.ts';

/**
 * The stages on real data: F02, F03 and the F04 resolver. F10 and F11 add their resolvers here.
 * The F04 resolver is loaded only now, so that importing the engine does not load the TypeScript
 * compiler.
 */
async function defaultStages(): Promise<Stages> {
  const { resolveScripts } = await import('../resolve/resolve-scripts.ts');
  const scripts: Resolver = ({ snapshot, parse }) =>
    resolveScripts({
      commitSha: snapshot.commitSha,
      files: snapshot.files,
      parsable: snapshot.parsable,
      packages: snapshot.packages,
      configs: snapshot.configFiles,
      parsed: parse,
    });
  return {
    snapshot: ({ repositoryPath, ref }) => readSnapshot(repositoryPath, ref),
    parse: ({ commitSha, packages, parsable }) =>
      parseSources({ commitSha, packages, files: parsable }),
    resolvers: [scripts],
  };
}

/** The index of one revision of a repository (FR-16). */
export async function indexRepository(
  repositoryPath: string,
  ref: string,
): Promise<RepositoryIndex> {
  return runIndexing(await defaultStages(), { repositoryPath, ref });
}

/** The same index, with the parse records and the texts that a comparison needs (F06). */
export async function indexRevision(repositoryPath: string, ref: string): Promise<IndexedRevision> {
  return runStages(await defaultStages(), { repositoryPath, ref });
}

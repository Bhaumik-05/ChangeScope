import type { RepositoryIndex } from '@cs/contracts';
import { assembleIndex } from './assemble-index.ts';
import type { IndexRequest, ResolverOutput, Stages } from './stages.ts';

/**
 * Snapshot, parse, each resolver in order, then `assembleIndex` (FR-16). A stage that throws, such
 * as with a `ChangeScopeError`, stops the run with that error unchanged and no partial index is
 * returned. A limitation never stops the run: it ends up in `diagnostics` (SRS §3.7).
 */
export async function runIndexing(stages: Stages, request: IndexRequest): Promise<RepositoryIndex> {
  const snapshot = await stages.snapshot(request);
  const parse = await stages.parse(snapshot);
  const outputs: ResolverOutput[] = [];
  for (const resolve of stages.resolvers) {
    outputs.push(resolve({ snapshot, parse, earlier: [...outputs] }));
  }
  return assembleIndex({ snapshot, parse, resolvers: outputs });
}

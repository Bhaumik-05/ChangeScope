import type { RepositoryIndex } from '@cs/contracts';
import { applyEdits, type Earlier } from './apply-edits.ts';
import { assembleIndex } from './assemble-index.ts';
import type {
  IndexedRevision,
  IndexRequest,
  ParseResult,
  SnapshotResult,
  Stages,
} from './stages.ts';

/** Each resolver in order, with its edits applied before the next one. */
function runResolvers(
  resolvers: Stages['resolvers'],
  snapshot: SnapshotResult,
  parse: ParseResult,
): Earlier {
  for (;;) {
    let results: Earlier = { parse, earlier: [] };
    let again = false;
    for (const resolve of resolvers) {
      const output = resolve({ snapshot, ...results });
      again = output.runAgain === true;
      if (again) break;
      if (output.edits) results = applyEdits(output.edits, results);
      results = { ...results, earlier: [...results.earlier, output] };
    }
    if (!again) return results;
  }
}

/**
 * Snapshot, parse, each resolver in order, then `assembleIndex` (FR-16). A stage that throws, such
 * as with a `ChangeScopeError`, stops the run with that error unchanged and no partial index is
 * returned. A limitation never stops the run: it ends up in `diagnostics` (SRS §3.7).
 */
export async function runStages(stages: Stages, request: IndexRequest): Promise<IndexedRevision> {
  const snapshot = await stages.snapshot(request);
  const parsed = await stages.parse(snapshot);
  const { parse, earlier } = runResolvers(stages.resolvers, snapshot, parsed);
  return {
    index: assembleIndex({ snapshot, parse, resolvers: earlier }),
    parsed: parse.files,
    texts: new Map(snapshot.parsable.map(({ path, text }) => [path, text])),
    testFiles: snapshot.testFiles,
    foundIn: new Map(earlier.flatMap((output) => [...(output.foundIn ?? [])])),
  };
}

/** The index alone, for a caller that does not compare. */
export async function runIndexing(stages: Stages, request: IndexRequest): Promise<RepositoryIndex> {
  return (await runStages(stages, request)).index;
}

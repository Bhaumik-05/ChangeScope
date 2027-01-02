import type { Entity } from '@cs/contracts';
import type { Parsers } from '../parse/grammars.ts';
import { parseFile } from '../parse/parse-sources.ts';
import type { Addition, ParsedFile } from '../parse/types.ts';
import type { Edits, ResolverInput } from '../pipelines/stages.ts';

/** A file that was read again with what a resolver found in it. */
export interface ReadAgain {
  /** The entities that differ from those of the first reading. */
  replaced: Edits['entities'];
  added: Entity[];
  file: Required<Pick<ParsedFile, 'path' | 'names' | 'additions'>>;
}

/**
 * Reads files again with additions, by the code that read them first. So the new entities, the
 * numbers and the hashes of what encloses them are as if F03 had known of them.
 */
export function fileReader({ snapshot, parse, earlier }: ResolverInput, parsers: Parsers) {
  const sources = new Map(snapshot.parsable.map((file) => [file.path, file]));
  const records = new Map(parse.files.map((file) => [file.path, file]));
  // What an earlier resolver added to a file is in it too.
  const held = [...parse.entities, ...earlier.flatMap(({ entities }) => entities ?? [])];
  const byId = new Map(held.map((entity) => [entity.id, entity]));
  const wholeFiles = new Map(
    parse.entities.flatMap((e) => (e.kind === 'file' ? [[e.path, e] as const] : [])),
  );

  return (path: string, found: readonly Addition[]): ReadAgain | undefined => {
    const source = sources.get(path);
    const before = records.get(path);
    if (!source || !before) return undefined;
    const additions = [...(before.additions ?? []), ...found];
    const { entities, names } = parseFile(
      snapshot.commitSha,
      { ...source, additions },
      before.grammar,
      parsers,
    );
    const now = new Map(entities.map((entity) => [entity.id, entity]));
    // The same declaration has its name at the same place in both readings.
    // Several endpoints of one route call are in the same order in both.
    const old = new Map<string, string[]>();
    for (const { entityId, range } of before.names) {
      const place = JSON.stringify(range);
      old.set(place, [...(old.get(place) ?? []), entityId]);
    }
    const pairs = names.map(({ entityId, range }) => ({
      was: byId.get(old.get(JSON.stringify(range))?.shift() ?? ''),
      by: now.get(entityId),
    }));
    pairs.push({ was: wholeFiles.get(path), by: entities.find(({ kind }) => kind === 'file') });
    return {
      replaced: pairs.flatMap(({ was, by }) =>
        was && by && JSON.stringify(was) !== JSON.stringify(by) ? [{ id: was.id, by }] : [],
      ),
      added: pairs.flatMap(({ was, by }) => (!was && by ? [by] : [])),
      file: { path, names, additions },
    };
  };
}

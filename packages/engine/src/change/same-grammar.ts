import type { Entity } from '@cs/contracts';
import type { Parsers } from '../parse/grammars.ts';
import { parseFile } from '../parse/parse-sources.ts';
import type { Grammar, ParsedFile } from '../parse/types.ts';
import type { IndexedRevision } from '../pipelines/stages.ts';

interface Sides {
  base: IndexedRevision;
  head: IndexedRevision;
}

/** A file as one grammar reads it. */
interface Reading {
  file: ParsedFile;
  /** The hash of each entity, by key. */
  hashes: ReadonlyMap<string, string>;
}

const scripts: ReadonlySet<Grammar> = new Set(['javascript', 'typescript', 'tsx']);

/** Reads a file of a revision with the given grammar; nothing when that finds a syntax error. */
function readWith(
  grammar: Grammar,
  file: ParsedFile,
  { index, texts }: IndexedRevision,
  parsers: Parsers,
): Reading | undefined {
  const source = index.files.find(({ path }) => path === file.path);
  const text = texts.get(file.path);
  if (source === undefined || text === undefined) return undefined;
  // Only hashes and records are taken, which do not depend on the layer.
  const read = parseFile(
    index.commitSha,
    { ...source, layer: 'unclassified', text, additions: file.additions ?? [] },
    grammar,
    parsers,
  );
  if (read.limitations.length > 0) return undefined;
  return {
    file: { ...file, grammar, imports: read.imports, exports: read.exports },
    hashes: new Map(read.entities.map(({ key, contentHash }) => [key, contentHash])),
  };
}

/** A revision with the files that were read again in place of those of its index. */
function withReadings(revision: IndexedRevision, readings: readonly Reading[]): IndexedRevision {
  const files = new Map(readings.map(({ file }) => [file.path, file]));
  const hashes = new Map(readings.flatMap((reading) => [...reading.hashes]));
  const rehashed = (entity: Entity): Entity => ({
    ...entity,
    contentHash: hashes.get(entity.key) ?? entity.contentHash,
  });
  return {
    ...revision,
    index: { ...revision.index, entities: revision.index.entities.map(rehashed) },
    parsed: revision.parsed.map((file) => files.get(file.path) ?? file),
  };
}

/**
 * The two revisions with hashes that can be compared across `renames`. Two grammars build different
 * trees for the same code, so a script renamed from `.js` to `.ts` has other hashes without any
 * edit. Both texts of such a file are read again by one grammar that finds no error in either: that
 * of head, that of base, or that of TSX. When there is none, the hashes of the indexes stay.
 */
export function withSameGrammar(
  { base, head }: Sides,
  renames: ReadonlyMap<string, string>,
  parsers: Parsers,
): Sides {
  const before = new Map(base.parsed.map((file) => [file.path, file]));
  const after = new Map(head.parsed.map((file) => [file.path, file]));
  const readings: { base: Reading[]; head: Reading[] } = { base: [], head: [] };
  for (const [oldPath, path] of renames) {
    const [from, to] = [before.get(oldPath), after.get(path)];
    if (!from || !to || from.grammar === to.grammar) continue;
    if (!scripts.has(from.grammar) || !scripts.has(to.grammar)) continue;
    for (const grammar of new Set<Grammar>([to.grammar, from.grammar, 'tsx'])) {
      const old = readWith(grammar, from, base, parsers);
      const current = old && readWith(grammar, to, head, parsers);
      if (!old || !current) continue;
      readings.base.push(old);
      readings.head.push(current);
      break;
    }
  }
  if (readings.base.length === 0) return { base, head };
  return { base: withReadings(base, readings.base), head: withReadings(head, readings.head) };
}

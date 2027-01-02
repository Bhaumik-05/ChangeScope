import type { ChangedEntity, Entity } from '@cs/contracts';
import { compareChanges } from '../order.ts';
import { loadParsers, type Parsers } from '../parse/grammars.ts';
import { type FileParts, partsOfFile } from '../parse/parts.ts';
import type { IndexedRevision } from '../pipelines/stages.ts';
import { componentChanges } from './components.ts';
import { entityDetails, type FileContent, fileDetails, oneSidedDetails } from './details.ts';
import { findIncomplete } from './incomplete.ts';
import { type EntityPair, isWholeFile, matchEntities, renamedPaths } from './match.ts';
import { withSameGrammar } from './same-grammar.ts';
import { reorderedStylesheets } from './styles.ts';
import type { ChangeInput, ChangeResult, DetailKind, FallbackReason } from './types.ts';

/**
 * Head minus base. An entity that does not exist on one side counts as 0 there. One that exists
 * without a complexity gives no difference.
 */
function complexityChange({ base, head }: EntityPair): { complexityChange?: number } {
  const before = base === undefined ? 0 : base.complexity;
  const after = head === undefined ? 0 : head.complexity;
  return before === undefined || after === undefined ? {} : { complexityChange: after - before };
}

/** Whether a pair changed by itself. A different range, package or layer is no change. */
function isChanged({ base, head }: EntityPair): boolean {
  if (base === undefined || head === undefined) return true;
  // The entities in a renamed file do not change by it.
  const renamed = isWholeFile(head) && base.path !== head.path;
  return renamed || base.contentHash !== head.contentHash || base.exported !== head.exported;
}

/** The entry of a pair that is reported. */
function changeOf(
  pair: EntityPair,
  detailsOf: (base: Entity, head: Entity) => string[],
): ChangedEntity {
  const { base, head } = pair;
  if (base === undefined) {
    return {
      key: head.key,
      changeKind: 'added',
      detailKinds: oneSidedDetails(head),
      headId: head.id,
      headRange: head.range,
      ...complexityChange(pair),
    };
  }
  if (head === undefined) {
    return {
      key: base.key,
      changeKind: 'deleted',
      detailKinds: oneSidedDetails(base),
      baseId: base.id,
      baseRange: base.range,
      ...complexityChange(pair),
    };
  }
  return {
    key: head.key,
    changeKind: 'modified',
    detailKinds: detailsOf(base, head),
    baseId: base.id,
    headId: head.id,
    baseRange: base.range,
    headRange: head.range,
    ...complexityChange(pair),
  };
}

/** The entry of a file whose change is known, but not what it is. A side that was not read has no ID. */
function fallbackOf(
  { base, head }: EntityPair,
  isRenamed: boolean,
  reason: FallbackReason,
): ChangedEntity {
  const detailKinds: DetailKind[] = isRenamed ? ['renamed'] : [];
  return {
    key: (head ?? base).key,
    changeKind: 'modified',
    detailKinds,
    ...(base && { baseId: base.id, baseRange: base.range }),
    ...(head && { headId: head.id, headRange: head.range }),
    fallbackReason: reason,
  };
}

/**
 * Reads the records and parts of the file that holds an entity, with the parts of its `changed`
 * entities. Each file is parsed once, when it is first asked for.
 */
function contentReader(
  { index, parsed, texts }: IndexedRevision,
  changed: readonly Entity[],
  parsers: Parsers,
): (entity: Entity) => FileContent {
  const wanted = new Set(changed.map(({ key }) => key));
  const records = new Map(parsed.map((file) => [file.path, file]));
  const sources = new Map(index.files.map((file) => [file.path, file]));
  const read = new Map<string, FileContent>();
  return ({ path, layer }) => {
    let content = read.get(path);
    if (content === undefined) {
      const [source, file, text] = [sources.get(path), records.get(path), texts.get(path)];
      const parts: FileParts | undefined =
        source && file && text !== undefined
          ? partsOfFile(
              { ...source, layer, text, additions: file.additions ?? [] },
              file.grammar,
              parsers,
              wanted,
            )
          : undefined;
      content = { records: file, parts };
      read.set(path, content);
    }
    return content;
  };
}

/** The hashes that reading a revision again changed, by entity ID. */
const newHashes = (before: IndexedRevision, after: IndexedRevision) =>
  after.index.entities.flatMap(({ id, contentHash }, i): [string, string][] =>
    contentHash === before.index.entities[i]?.contentHash ? [] : [[id, contentHash]],
  );

/** The entities that were added, modified or deleted between two indexed revisions (FR-18). */
export async function detectChanges(input: ChangeInput): Promise<ChangeResult> {
  const parsers = await loadParsers();
  const renames = renamedPaths(input.diff.files);
  // From the diff, because a file that base did not analyze has no entity with the old path.
  const renamedTo = new Set(renames.values());
  const { base, head } = withSameGrammar(input, renames, parsers);
  const matched = matchEntities(base.index.entities, head.index.entities, renames);
  const { fallbacks, isUnknown, hidesExports, limitations } = findIncomplete(
    base.index,
    head.index,
    input.diff.files,
    matched,
    renames,
  );
  const fallbackEntries: ChangedEntity[] = [];
  // What can be told from the files as they were read.
  const known = matched.flatMap((pair): EntityPair[] => {
    const either = pair.head ?? pair.base;
    if (isWholeFile(either)) {
      const path = pair.head?.path ?? renames.get(either.path) ?? either.path;
      const reason = fallbacks.get(path);
      if (reason) {
        fallbackEntries.push(fallbackOf(pair, renamedTo.has(path), reason));
        return [];
      }
    }
    if (isUnknown(pair)) return [];
    // An error in an export list makes intact functions look as if they were not exported.
    return pair.base && pair.head && hidesExports(pair.head.path)
      ? [{ base: pair.base, head: { ...pair.head, exported: pair.base.exported } }]
      : [pair];
  });
  const { hasMember, hasOtherUse } = componentChanges(
    base.index,
    head.index,
    matched,
    known.filter(isChanged),
    renames,
  );
  const reordered = reorderedStylesheets(matched, renames);
  const hasOtherOrder = ({ kind, path }: Entity) => kind === 'file' && reordered.has(path);
  // Two changes that no hash of the entity itself shows: the methods of a class component are not
  // part of its own tokens, and nor is the order of the rules part of a stylesheet's.
  const pairs = known.filter(
    (pair) =>
      isChanged(pair) ||
      (pair.base && pair.head && (hasMember(pair.base, pair.head) || hasOtherOrder(pair.head))),
  );
  const sideOf = (side: 'base' | 'head') => pairs.flatMap((pair) => pair[side] ?? []);
  const baseContent = contentReader(base, sideOf('base'), parsers);
  const headContent = contentReader(head, sideOf('head'), parsers);
  const detailsOf = (before: Entity, after: Entity) => {
    if (isWholeFile(after)) {
      const kinds = fileDetails(before, after, (side) =>
        side === 'base' ? baseContent(before) : headContent(after),
      );
      if (hasOtherOrder(after)) kinds.push('rule-order');
      return kinds.sort();
    }
    const partsIn = ({ parts }: FileContent, { key }: Entity) => parts?.entities.get(key);
    const kinds: DetailKind[] = entityDetails(
      before,
      after,
      partsIn(baseContent(before), before),
      partsIn(headContent(after), after),
    );
    if (hasOtherUse(before, after)) kinds.push('component-use');
    if (hasMember(before, after)) kinds.push('member');
    return kinds.sort();
  };
  const entries = pairs.map((pair) => changeOf(pair, detailsOf));
  const hashes = new Map([...newHashes(input.base, base), ...newHashes(input.head, head)]);
  return {
    changedEntities: [...fallbackEntries, ...entries].sort(compareChanges),
    limitations,
    ...(hashes.size > 0 && { matchedHashes: hashes }),
  };
}

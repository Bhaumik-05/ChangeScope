import type { ChangedEntity, Entity } from '@cs/contracts';
import { compare } from '../order.ts';
import { loadParsers, type Parsers } from '../parse/grammars.ts';
import { type EntityParts, partsOfEntities } from '../parse/parts.ts';
import type { IndexedRevision } from '../pipelines/stages.ts';
import { entityDetails } from './details.ts';
import { type EntityPair, isWholeFile, matchEntities, renamedPaths } from './match.ts';
import type { ChangeInput, ChangeResult } from './types.ts';

/**
 * Head minus base. An entity that does not exist on one side counts as 0 there. One that exists
 * without a complexity gives no difference.
 */
function complexityChange({ base, head }: EntityPair): { complexityChange?: number } {
  const before = base === undefined ? 0 : base.complexity;
  const after = head === undefined ? 0 : head.complexity;
  return before === undefined || after === undefined ? {} : { complexityChange: after - before };
}

/** Whether a pair is reported. A different range, package or layer is no change. */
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
      detailKinds: [],
      headId: head.id,
      headRange: head.range,
      ...complexityChange(pair),
    };
  }
  if (head === undefined) {
    return {
      key: base.key,
      changeKind: 'deleted',
      detailKinds: [],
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

type PartsOf = (entity: Entity) => EntityParts | undefined;

/**
 * Reads the parts of the `changed` entities of one revision. Each of their files is parsed once,
 * when the first of its entities is asked for.
 */
function partsReader(
  { index, parsed, texts }: IndexedRevision,
  changed: readonly Entity[],
  parsers: Parsers,
): PartsOf {
  const wanted = new Set(changed.map(({ key }) => key));
  const grammars = new Map(parsed.map(({ path, grammar }) => [path, grammar]));
  const sources = new Map(index.files.map((file) => [file.path, file]));
  const read = new Map<string, ReadonlyMap<string, EntityParts>>();
  return ({ key, path, layer }) => {
    let parts = read.get(path);
    if (parts === undefined) {
      const [source, grammar, text] = [sources.get(path), grammars.get(path), texts.get(path)];
      parts =
        source && grammar && text !== undefined
          ? partsOfEntities({ ...source, layer, text }, grammar, parsers, wanted)
          : new Map<string, EntityParts>();
      read.set(path, parts);
    }
    return parts.get(key);
  };
}

function compareChanges(a: ChangedEntity, b: ChangedEntity): number {
  return (
    compare(a.key, b.key) ||
    compare(a.changeKind, b.changeKind) ||
    compare(a.baseId ?? '', b.baseId ?? '') ||
    compare(a.headId ?? '', b.headId ?? '')
  );
}

/** The entities that were added, modified or deleted between two indexed revisions (FR-18). */
export async function detectChanges({ base, head, diff }: ChangeInput): Promise<ChangeResult> {
  const pairs = matchEntities(
    base.index.entities,
    head.index.entities,
    renamedPaths(diff.files),
  ).filter(isChanged);
  const parsers = await loadParsers();
  const sideOf = (side: 'base' | 'head') => pairs.flatMap((pair) => pair[side] ?? []);
  const baseParts = partsReader(base, sideOf('base'), parsers);
  const headParts = partsReader(head, sideOf('head'), parsers);
  const changedEntities = pairs
    .map((pair) =>
      changeOf(pair, (before, after) =>
        entityDetails(before, after, baseParts(before), headParts(after)),
      ),
    )
    .sort(compareChanges);
  return { changedEntities, limitations: [] };
}

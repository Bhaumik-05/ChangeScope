import type { Limitation, RepositoryIndex, SourceFile } from '@cs/contracts';
import type { ChangedFile } from '../git/diff.ts';
import { parsableTypes, unsupportedTypes } from '../git/paths.ts';
import type { SkipReason } from '../git/skip.ts';
import { compareLimitations } from '../order.ts';
import type { IndexedRevision } from '../pipelines/stages.ts';
import { type EntityPair, isWholeFile } from './match.ts';
import type { FallbackReason } from './types.ts';

/** A file of one revision, and how far it was read. */
interface FileState {
  file: SourceFile;
  state: 'read' | 'broken' | 'not-analyzed';
  /** Why it was not read fully, to follow "In head, the file ". */
  cause: string;
}

/** Every file of a revision by path. */
function fileStates({ files, entities, diagnostics }: RepositoryIndex): Map<string, FileState> {
  const analyzed = new Set(entities.filter(isWholeFile).map(({ path }) => path));
  const errors = new Map<string, string>();
  for (const { code, path, range } of diagnostics) {
    if (code !== 'PARSE_ERROR' || path === undefined) continue;
    // Only a file that is nested too deeply has an error without a place.
    if (range) errors.set(path, 'has a syntax error');
    else if (!errors.has(path)) errors.set(path, 'is nested too deeply');
  }
  return new Map(
    files.map((file): [string, FileState] => {
      const error = errors.get(file.path);
      if (analyzed.has(file.path)) {
        return [file.path, { file, state: error ? 'broken' : 'read', cause: error ?? '' }];
      }
      const cause = file.skipReason
        ? `was skipped (${file.skipReason})`
        : (error ?? 'is of a type that is not analyzed');
      return [file.path, { file, state: 'not-analyzed', cause }];
    }),
  );
}

/**
 * The files of a revision that were not read fully: those with a syntax error, and those that have
 * no `file` or `document` entity.
 */
export function notFullyRead(index: RepositoryIndex): Set<string> {
  const states = [...fileStates(index)];
  return new Set(states.filter(([, { state }]) => state !== 'read').map(([path]) => path));
}

/** The types that are analyzed, or that F02 lists under `UNSUPPORTED_FILE_TYPE`. */
const sourceTypes: ReadonlySet<string> = new Set([...parsableTypes, ...unsupportedTypes]);

/** What is left out by design, so nothing is missing without it. */
const excluded: ReadonlySet<string | undefined> = new Set<SkipReason>([
  'node-modules',
  'build-output',
  'minified',
  'symlink',
  'submodule',
]);

const isOneSided = ({ base, head }: EntityPair) => base === undefined || head === undefined;
const isEdited = ({ base, head }: EntityPair) => base?.contentHash !== head?.contentHash;

/** What must not be concluded from files that were not read fully (NFR-06). Paths are those in head. */
export interface Incomplete {
  /** Why a `file` or `document` is reported as modified without knowing what changed in it. */
  fallbacks: ReadonlyMap<string, FallbackReason>;
  /** Whether an entity can be missing on one side only because its file was not read there. */
  isUnknown: (pair: EntityPair) => boolean;
  /** Whether the `exported` flags of a file cannot be compared. */
  hidesExports: (path: string) => boolean;
  /** One `CHANGE_NOT_FULLY_ANALYZED` for each file whose change was not analyzed fully. */
  limitations: Limitation[];
}

function limitationOf(
  path: string,
  before: FileState | undefined,
  after: FileState | undefined,
  oneSided: number,
): Limitation {
  const causes = [
    ...(before && before.state !== 'read' ? [`In base, the file ${before.cause}.`] : []),
    ...(after && after.state !== 'read' ? [`In head, the file ${after.cause}.`] : []),
  ];
  return {
    code: 'CHANGE_NOT_FULLY_ANALYZED',
    message:
      `${causes.join(' ')} Entities found on one side only: ${oneSided}. Added or deleted ` +
      'entities and changed exports may be missing, and the complexity total is incomplete.',
    path,
  };
}

/** `pairs` holds every entity of both revisions. */
export function findIncomplete(
  base: IndexedRevision,
  head: IndexedRevision,
  changedFiles: readonly ChangedFile[],
  pairs: readonly EntityPair[],
  renames: ReadonlyMap<string, string>,
): Incomplete {
  const [before, after] = [fileStates(base.index), fileStates(head.index)];
  const pathInHead = (path: string) => renames.get(path) ?? path;
  const pathOf = ({ base: from, head: to }: EntityPair) => (to ? to.path : pathInHead(from.path));
  const inDiff = new Set(changedFiles.map(({ path }) => path));
  const baseStates = new Map([...before].map(([path, state]) => [pathInHead(path), state]));
  const pairsOf = new Map<string, EntityPair[]>();
  for (const pair of pairs) {
    const held = pairsOf.get(pathOf(pair));
    if (held) held.push(pair);
    else pairsOf.set(pathOf(pair), [pair]);
  }

  // What was found in several files, none of them its path, can be missing because of each.
  const hidden = new Set<EntityPair>();
  const isUnread = (path: string) =>
    [baseStates.get(path), after.get(path)].some((side) => side && side.state !== 'read');
  for (const pair of pairs.filter(isOneSided)) {
    const found = pair.head
      ? head.foundIn?.get(pair.head.id)
      : [...(base.foundIn?.get(pair.base.id) ?? [])].map(pathInHead);
    for (const path of found ?? []) {
      if (!isUnread(path)) continue;
      hidden.add(pair);
      pairsOf.set(path, [...(pairsOf.get(path) ?? []), pair]);
    }
  }

  const incomplete = new Set<string>();
  const broken = new Set<string>();
  const fallbacks = new Map<string, FallbackReason>();
  const limitations: Limitation[] = [];
  for (const path of new Set([...baseStates.keys(), ...after.keys()])) {
    const [from, to] = [baseStates.get(path), after.get(path)];
    const sides = [from, to].filter((side) => side !== undefined);
    if (sides.every(({ state }) => state === 'read')) continue;
    const ofFile = pairsOf.get(path) ?? [];
    const oneSided = ofFile.filter(isOneSided).length;
    const notAnalyzed = sides.some(({ state }) => state === 'not-analyzed');

    if (from && to) {
      incomplete.add(path);
      if (sides.some(({ state }) => state === 'broken')) broken.add(path);
      const ownChanged = ofFile.some(
        (pair) => isWholeFile(pair.head ?? pair.base) && isEdited(pair),
      );
      if (inDiff.has(path) && (notAnalyzed || oneSided > 0 || ownChanged)) {
        fallbacks.set(path, notAnalyzed ? 'not-analyzed' : 'syntax-error');
      }
    }

    if (!inDiff.has(path) && oneSided === 0) continue;
    if (!sides.some(({ file }) => sourceTypes.has(file.fileType))) continue;
    if (sides.every(({ file }) => excluded.has(file.skipReason))) continue;
    // Such as an edited comment beside a syntax error. When neither side has entities to compare,
    // only the same bytes under the same path show that nothing changed.
    const isSame =
      ofFile.length > 0
        ? !ofFile.some(isEdited)
        : from?.file.path === to?.file.path && from?.file.contentHash === to?.file.contentHash;
    if (!isSame) limitations.push(limitationOf(path, from, to, oneSided));
  }

  const isLostPackage = ({ base: from, head: to }: EntityPair) => {
    const { kind, path } = from ?? to;
    const manifest = path === '.' ? 'package.json' : `${path}/package.json`;
    return kind === 'package' && (from ? after : before).has(manifest);
  };
  return {
    fallbacks,
    isUnknown: (pair) =>
      isOneSided(pair) && (hidden.has(pair) || incomplete.has(pathOf(pair)) || isLostPackage(pair)),
    hidesExports: (path) => broken.has(path),
    limitations: limitations.sort(compareLimitations),
  };
}

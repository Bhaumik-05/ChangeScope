import type { DiffResult, ImpactInput, IndexedRevision, ParsedFile } from '../../src/index.ts';

/** Puts the items of a list in another order. */
export type Order = <T>(items: readonly T[]) => T[];

/** A small deterministic shuffle, so a failing order can be repeated. */
export const shuffledBy =
  (seed: number): Order =>
  (items) => {
    const copy = [...items];
    let state = seed;
    for (let i = copy.length - 1; i > 0; i -= 1) {
      state = (state * 1103515245 + 12345) % 2147483648;
      const j = state % (i + 1);
      const held = copy[i] as (typeof copy)[number];
      copy[i] = copy[j] as (typeof copy)[number];
      copy[j] = held;
    }
    return copy;
  };

export const reversed: Order = (items) => [...items].reverse();

/** The names inside one import stay: they are in the order of the source, which counts. */
const reorderFile = (file: ParsedFile, order: Order): ParsedFile => ({
  ...file,
  imports: order(file.imports),
  exports: order(file.exports),
  names: order(file.names),
  references: order(file.references),
});

/** Every list of an indexed revision in another order, also those inside its items. */
export function reorderRevision(
  { index, parsed, texts, testFiles }: IndexedRevision,
  order: Order,
): IndexedRevision {
  return {
    index: {
      ...index,
      files: order(index.files).map((file) => ({
        ...file,
        roleEvidence: order(file.roleEvidence),
      })),
      entities: order(index.entities),
      dependencies: order(index.dependencies).map((link) => ({
        ...link,
        evidence: order(link.evidence),
      })),
      unresolvedReferences: order(index.unresolvedReferences).map((reference) => ({
        ...reference,
        candidateTargetIds: order(reference.candidateTargetIds),
      })),
      diagnostics: order(index.diagnostics),
    },
    parsed: order(parsed).map((file) => reorderFile(file, order)),
    texts: new Map(order([...texts])),
    testFiles: order(testFiles),
  };
}

export const reorderDiff = ({ files, limitations }: DiffResult, order: Order): DiffResult => ({
  files: order(files).map((file) => ({ ...file, hunks: order(file.hunks) })),
  limitations: order(limitations),
});

/** The input with every list in another order, also those inside its items. */
export const reorderInput = (input: ImpactInput, ofBase: Order, ofHead: Order): ImpactInput => ({
  base: reorderRevision(input.base, ofBase),
  head: reorderRevision(input.head, ofHead),
  diff: reorderDiff(input.diff, ofHead),
  changes: {
    ...input.changes,
    changedEntities: ofHead(input.changes.changedEntities).map((each) => ({
      ...each,
      detailKinds: ofHead(each.detailKinds),
    })),
    limitations: ofHead(input.changes.limitations),
  },
});

const same: Order = (items) => [...items];
/** The orders to try: a name, that of base and that of head. */
export const orders: [string, Order, Order][] = [
  ['both reversed', reversed, reversed],
  ['base reversed', reversed, same],
  ['head reversed', same, reversed],
  ...[1, 7, 99].map((seed): [string, Order, Order] => [
    `seed ${seed}`,
    shuffledBy(seed),
    shuffledBy(seed + 1),
  ]),
];

import type { Entity } from '@cs/contracts';
import { compareRanges } from '../order.ts';
import type { EntityPair } from './match.ts';

const isRule = ({ kind }: Entity) => kind === 'selector' || kind === 'style-rule';

const startOf = ({ range: { startLine, startColumn } }: Entity) => ({
  startLine,
  startColumn,
  endLine: startLine,
  endColumn: startColumn,
});
const byStart = (a: Entity, b: Entity) => compareRanges(startOf(a), startOf(b));

/** What rules that cannot be told apart have in common, with their path in head. */
const written = (path: string, { kind, qualifiedName, contentHash }: Entity) =>
  JSON.stringify([path, kind, qualifiedName, contentHash]);

/**
 * The paths in head of the stylesheets where two unchanged rules swapped places (FR-19). The later
 * rule wins, so their order counts although no hash holds it. `pairs` holds every entity of both
 * revisions.
 */
export function reorderedStylesheets(
  pairs: readonly EntityPair[],
  renames: ReadonlyMap<string, string>,
): Set<string> {
  // When one of several equal rules was added or deleted, nothing tells which one it was. Their
  // pairs would then show a move that did not happen.
  const uncertain = new Set<string>();
  const unchanged = new Map<string, { base: Entity; head: Entity }[]>();
  for (const { base, head } of pairs) {
    if (!isRule(head ?? base)) continue;
    if (base && head && base.contentHash === head.contentHash) {
      const held = unchanged.get(head.path);
      if (held) held.push({ base, head });
      else unchanged.set(head.path, [{ base, head }]);
      continue;
    }
    if (base) uncertain.add(written(renames.get(base.path) ?? base.path, base));
    if (head) uncertain.add(written(head.path, head));
  }

  const reordered = new Set<string>();
  for (const [path, rules] of unchanged) {
    const inBase = rules
      .filter(({ head }) => !uncertain.has(written(path, head)))
      // Names that share a rule start at the same place.
      .sort((a, b) => byStart(a.base, b.base) || byStart(a.head, b.head));
    const swapped = inBase.some(({ head }, i) => {
      const next = inBase[i + 1];
      return next !== undefined && byStart(head, next.head) > 0;
    });
    if (swapped) reordered.add(path);
  }
  return reordered;
}

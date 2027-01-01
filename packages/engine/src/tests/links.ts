// What the test files of one revision use (F09 spec, "Linking tests to entities"; FR-24).
import type { Dependency, Range } from '@cs/contracts';
import type { DependencyGraph } from '../graph/graph.ts';
import { compare, compareRanges } from '../order.ts';

/** How a test file uses an entity outside it: itself, or through test code only. */
export interface TestLink {
  entityId: string;
  /** Where the use starts, in the test file. */
  evidence: Range;
  /** `inferred` when one of the links is. */
  status: Dependency['status'];
  /** The entities of test code between the test file and the entity. */
  between: number;
  /** The link that leaves the test file, and the one that reaches the entity. */
  first: Dependency;
  last: Dependency;
}

const byStatus = (a: { status: Dependency['status'] }, b: { status: Dependency['status'] }) =>
  Number(a.status === 'inferred') - Number(b.status === 'inferred');

/** The first range of a link, and that of its source for a link without one. */
function evidenceOf(graph: DependencyGraph, { evidence, sourceId }: Dependency): Range | undefined {
  return [...evidence].sort(compareRanges)[0] ?? graph.node(sourceId)?.entity.range;
}

const compareEnds = (a: Dependency, b: Dependency) =>
  compare(a.sourceId, b.sourceId) || compare(a.type, b.type);

/** Of chains with one status, the earliest. The rest makes the choice independent of any order. */
const compareLinks = (a: TestLink, b: TestLink) =>
  compareRanges(a.evidence, b.evidence) ||
  compareEnds(a.first, b.first) ||
  compareEnds(a.last, b.last);

/** One link to each entity that `id` uses: a resolved one, then the first type (F07). */
function linksFrom(graph: DependencyGraph, id: string): Iterable<Dependency> {
  const toTarget = new Map<string, Dependency>();
  for (const link of graph.outgoing(id)) {
    const held = toTarget.get(link.targetId);
    if (!held || byStatus(link, held) < 0) toTarget.set(link.targetId, link);
  }
  return toTarget.values();
}

/** The chain that `link` makes longer, or starts. */
function extend(
  graph: DependencyGraph,
  chain: TestLink | undefined,
  link: Dependency,
): TestLink | undefined {
  const { targetId: entityId, status } = link;
  if (chain) {
    const both = chain.status === 'inferred' ? chain.status : status;
    return { ...chain, entityId, status: both, between: chain.between + 1, last: link };
  }
  const evidence = evidenceOf(graph, link);
  return evidence && { entityId, evidence, status, between: 0, first: link, last: link };
}

/**
 * The entities that a test file uses, each once with its best link: the fewest steps, then a
 * resolved one, then the earliest. What lies behind a production entity is not followed.
 */
export function linksOf(graph: DependencyGraph, testPath: string): TestLink[] {
  const found: TestLink[] = [];
  const seen = new Set(graph.inFile(testPath).map(({ id }) => id));
  /** The chains to each entity of the last step, or none for those of the test file. */
  let step: [string, (TestLink | undefined)[]][] = [...seen].map((id) => [id, [undefined]]);
  while (step.length > 0) {
    // The best of each status: when a later link is inferred, the earliest counts, resolved or not.
    const next = new Map<string, Partial<Record<Dependency['status'], TestLink>>>();
    for (const [id, chains] of step) {
      for (const link of linksFrom(graph, id)) {
        if (seen.has(link.targetId)) continue;
        for (const chain of chains) {
          const longer = extend(graph, chain, link);
          if (!longer) continue;
          const best = next.get(link.targetId) ?? {};
          const held = best[longer.status];
          if (!held || compareLinks(longer, held) < 0) best[longer.status] = longer;
          next.set(link.targetId, best);
        }
      }
    }
    step = [];
    for (const [id, { resolved, inferred }] of next) {
      seen.add(id);
      const chains = [resolved, inferred].filter((each) => each !== undefined);
      found.push(...chains.slice(0, 1));
      if (graph.node(id)?.entity.layer === 'test') step.push([id, chains]);
    }
  }
  return found;
}

/** Every entity that a test file reaches through any chain of links, and those of the files. */
export function reachedFrom(
  graph: DependencyGraph,
  testPaths: readonly string[],
): ReadonlySet<string> {
  const reached = new Set(testPaths.flatMap((path) => graph.inFile(path).map(({ id }) => id)));
  // The set grows while it is read.
  for (const id of reached) for (const { targetId } of graph.outgoing(id)) reached.add(targetId);
  return reached;
}

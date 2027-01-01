// What the test files of one revision use (F09 spec, "Linking tests to entities"; FR-24).
import type { Dependency, Range } from '@cs/contracts';
import type { DependencyGraph } from '../graph/graph.ts';
import { compare, compareRanges } from '../order.ts';

/** How a test file uses an entity outside it. */
export interface TestLink {
  entityId: string;
  /** Where the use starts, in the test file. */
  evidence: Range;
  status: Dependency['status'];
  /** The link that leaves the test file. */
  first: Dependency;
}

const byStatus = (a: { status: Dependency['status'] }, b: { status: Dependency['status'] }) =>
  Number(a.status === 'inferred') - Number(b.status === 'inferred');

/** The first range of a link, and that of its source for a link without one. */
function evidenceOf(graph: DependencyGraph, { evidence, sourceId }: Dependency): Range | undefined {
  return [...evidence].sort(compareRanges)[0] ?? graph.node(sourceId)?.entity.range;
}

/** A resolved link, then the earliest. The rest only makes the choice independent of any order. */
const compareLinks = (a: TestLink, b: TestLink) =>
  byStatus(a, b) ||
  compareRanges(a.evidence, b.evidence) ||
  compare(a.first.sourceId, b.first.sourceId) ||
  compare(a.first.type, b.first.type);

/** The entities that a test file uses, each once with its best link. */
export function linksOf(graph: DependencyGraph, testPath: string): TestLink[] {
  const best = new Map<string, TestLink>();
  for (const { id } of graph.inFile(testPath)) {
    // Of two links with the same ends, a resolved one counts, then the first type (F07).
    const toTarget = new Map<string, Dependency>();
    for (const link of graph.outgoing(id)) {
      const held = toTarget.get(link.targetId);
      if (!held || byStatus(link, held) < 0) toTarget.set(link.targetId, link);
    }
    for (const [entityId, first] of toTarget) {
      const evidence = evidenceOf(graph, first);
      if (!evidence || graph.node(entityId)?.entity.path === testPath) continue;
      const link = { entityId, evidence, status: first.status, first };
      const held = best.get(entityId);
      if (!held || compareLinks(link, held) < 0) best.set(entityId, link);
    }
  }
  return [...best.values()];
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

// Which existing tests are worth running (F09 spec; FR-24, FR-25). Nothing is run.
import type {
  AnalysisReport,
  Impact,
  ReportLimitation,
  TestMapping,
  TestRecommendation,
} from '@cs/contracts';
import { buildGraph } from '../graph/build-graph.ts';
import type { DependencyGraph } from '../graph/graph.ts';
import { idIn, withImpact } from '../impact/starts.ts';
import type { ImpactInput } from '../impact/types.ts';
import { compare } from '../order.ts';
import { linksOf, reachedFrom, type TestLink } from './links.ts';
import { type Cause, reasonOf } from './reason.ts';

export type TestResult = Pick<
  AnalysisReport,
  'testMappings' | 'testRecommendations' | 'entitiesWithoutTests'
> & { limitations: ReportLimitation[] };

/** A changed or affected entity. */
interface Relevant {
  /** 0 for a changed one. */
  distance: number;
  inferred: boolean;
  cause: Cause;
}

/** A test file with a relevant entity that it uses. */
interface Candidate extends Pick<TestRecommendation, 'testPath' | 'distance' | 'status'> {
  link: TestLink;
  relevant: Relevant;
}

/** The entities of head where impact starts and its impacts. One that is both is a start. */
function relevantIn(
  graph: DependencyGraph,
  { changes }: ImpactInput,
  impacts: readonly Impact[],
): Map<string, Relevant> {
  const relevant = new Map<string, Relevant>();
  for (const { entityId, revision, distance, inferred, causedBy } of impacts) {
    const first = graph.node([...causedBy].sort(compare)[0] ?? '')?.entity;
    if (revision !== 'head' || !first) continue;
    const cause = { distance, first, others: causedBy.length - 1 };
    relevant.set(entityId, { distance, inferred, cause });
  }
  for (const each of withImpact(changes.changedEntities)) {
    const id = idIn('head', each);
    if (id === undefined) continue;
    relevant.set(id, { distance: 0, inferred: false, cause: { changeKind: each.changeKind } });
  }
  return relevant;
}

/** The order of the reasons of one test, and of the tests among each other (FR-25). */
const compareCandidates = (a: Candidate, b: Candidate) =>
  a.distance - b.distance ||
  Number(a.status === 'inferred') - Number(b.status === 'inferred') ||
  compare(a.testPath, b.testPath) ||
  compare(a.link.entityId, b.link.entityId);

/** Why no test is recommended, when something changed (NFR-06). */
function whyEmpty(testFiles: number): ReportLimitation {
  return testFiles === 0
    ? { code: 'NO_TEST_FILES', message: 'The head revision has no Jest or Vitest test file.' }
    : {
        code: 'NO_MATCHING_TEST',
        message: `No test file is known to use a changed or affected entity. Test files searched: ${testFiles}.`,
      };
}

/** The tests of head that use changed or affected code, best first, and what no test reaches. */
export function recommendTests(input: ImpactInput, impacts: readonly Impact[]): TestResult {
  const { head, changes } = input;
  if (changes.changedEntities.length === 0) {
    return { testMappings: [], testRecommendations: [], entitiesWithoutTests: [], limitations: [] };
  }
  const graph = buildGraph(head.index);
  const relevant = relevantIn(graph, input, impacts);
  const testPaths = head.testFiles.map(({ path }) => path);

  const candidates = testPaths
    .flatMap((testPath) =>
      linksOf(graph, testPath).flatMap((link): Candidate[] => {
        const found = relevant.get(link.entityId);
        if (!found) return [];
        const status = found.inferred ? 'inferred' : link.status;
        const distance = found.distance + link.between;
        return [{ testPath, distance, status, link, relevant: found }];
      }),
    )
    .sort(compareCandidates);
  // The first of each test is its best reason.
  const best = new Map<string, Candidate>();
  for (const each of candidates) if (!best.has(each.testPath)) best.set(each.testPath, each);

  const reached = reachedFrom(graph, testPaths);
  return {
    testMappings: candidates
      .map(
        ({ testPath, link: { entityId, evidence, status } }): TestMapping => ({
          testPath,
          entityId,
          evidence,
          status,
        }),
      )
      .sort((a, b) => compare(a.testPath, b.testPath) || compare(a.entityId, b.entityId)),
    testRecommendations: [...best.values()].flatMap(
      ({ testPath, distance, status, link, relevant: { cause } }, i) => {
        const entity = graph.node(link.entityId)?.entity;
        if (!entity) return [];
        const reason = reasonOf(link, entity, cause, status);
        return { testPath, rank: i + 1, reason, distance, status, entityId: entity.id };
      },
    ),
    entitiesWithoutTests: [...relevant.keys()]
      .filter((id) => {
        const entity = graph.node(id)?.entity;
        return entity && entity.layer !== 'test' && entity.kind !== 'package' && !reached.has(id);
      })
      .sort(compare),
    limitations: best.size === 0 ? [whyEmpty(testPaths.length)] : [],
  };
}

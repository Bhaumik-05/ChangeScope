// Which existing tests are worth running (F09 spec; FR-24, FR-25). Nothing is run.
import type {
  AnalysisReport,
  ChangeKind,
  Impact,
  ReportLimitation,
  TestMapping,
  TestRecommendation,
} from '@cs/contracts';
import { isWholeFile } from '../change/match.ts';
import { buildGraph } from '../graph/build-graph.ts';
import type { DependencyGraph } from '../graph/graph.ts';
import { idIn, withImpact } from '../impact/starts.ts';
import type { ImpactInput } from '../impact/types.ts';
import { compare } from '../order.ts';
import { linksOf, reachedFrom, type TestLink } from './links.ts';
import { type Cause, ownReason, reasonOf } from './reason.ts';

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

type Reason = Omit<TestRecommendation, 'rank' | 'reason'>;

/** A test file with a relevant entity that it uses. */
interface Use extends Reason {
  link: TestLink;
  cause: Cause;
}

/** A test file that was changed itself. */
interface OwnChange extends Reason {
  link?: undefined;
  changeKind: ChangeKind;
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
const compareReasons = (a: Use | OwnChange, b: Use | OwnChange) =>
  a.distance - b.distance ||
  Number(a.status === 'inferred') - Number(b.status === 'inferred') ||
  compare(a.testPath, b.testPath) ||
  Number(!a.link) - Number(!b.link) ||
  compare(a.entityId, b.entityId);

/**
 * The change of a test file as a reason, by its first changed entity: an entity of the file where
 * impact starts. The file was added when its own entity was.
 */
function ownChange(
  graph: DependencyGraph,
  testPath: string,
  relevant: ReadonlyMap<string, Relevant>,
): OwnChange[] {
  const changed = graph.inFile(testPath).flatMap((entity) => {
    const cause = relevant.get(entity.id)?.cause;
    return cause && 'changeKind' in cause ? [{ entity, changeKind: cause.changeKind }] : [];
  });
  const [first] = changed;
  if (!first) return [];
  const added = changed.some((each) => isWholeFile(each.entity) && each.changeKind === 'added');
  return [
    {
      testPath,
      distance: 0,
      status: 'resolved',
      entityId: first.entity.id,
      changeKind: added ? 'added' : 'modified',
    },
  ];
}

/** Why no test is recommended, when something changed (NFR-06). */
function whyEmpty(testFiles: number): ReportLimitation {
  return testFiles === 0
    ? { code: 'NO_TEST_FILES', message: 'The head revision has no Jest or Vitest test file.' }
    : {
        code: 'NO_MATCHING_TEST',
        message: `No test file is known to use a changed or affected entity. Test files searched: ${testFiles}.`,
      };
}

/**
 * The tests of head that use changed or affected code or were changed, best first, and what no test
 * reaches.
 */
export function recommendTests(input: ImpactInput, impacts: readonly Impact[]): TestResult {
  const { head, changes } = input;
  if (changes.changedEntities.length === 0) {
    return { testMappings: [], testRecommendations: [], entitiesWithoutTests: [], limitations: [] };
  }
  const graph = buildGraph(head.index);
  const relevant = relevantIn(graph, input, impacts);
  const testPaths = head.testFiles.map(({ path }) => path);

  const uses = testPaths.flatMap((testPath) =>
    linksOf(graph, testPath).flatMap((link): Use[] => {
      const { entityId, between } = link;
      const found = relevant.get(entityId);
      if (!found) return [];
      const status = found.inferred ? 'inferred' : link.status;
      const distance = found.distance + between;
      return [{ testPath, distance, status, entityId, link, cause: found.cause }];
    }),
  );
  const reasons = [
    ...uses,
    ...testPaths.flatMap((testPath) => ownChange(graph, testPath, relevant)),
  ].sort(compareReasons);
  // The first of each test is its best reason.
  const best = new Map<string, Use | OwnChange>();
  for (const each of reasons) if (!best.has(each.testPath)) best.set(each.testPath, each);

  const reached = reachedFrom(graph, testPaths);
  return {
    testMappings: uses
      .map(
        ({ testPath, link: { entityId, evidence, status } }): TestMapping => ({
          testPath,
          entityId,
          evidence,
          status,
        }),
      )
      .sort((a, b) => compare(a.testPath, b.testPath) || compare(a.entityId, b.entityId)),
    testRecommendations: [...best.values()].flatMap((each, i) => {
      const { testPath, distance, status, entityId } = each;
      const entity = graph.node(entityId)?.entity;
      if (!entity) return [];
      const reason = each.link
        ? reasonOf(each.link, entity, each.cause, status)
        : ownReason(each.changeKind);
      return { testPath, rank: i + 1, reason, distance, status, entityId };
    }),
    entitiesWithoutTests: [...relevant.keys()]
      .filter((id) => {
        const entity = graph.node(id)?.entity;
        return entity && entity.layer !== 'test' && entity.kind !== 'package' && !reached.has(id);
      })
      .sort(compare),
    limitations: best.size === 0 ? [whyEmpty(testPaths.length)] : [],
  };
}

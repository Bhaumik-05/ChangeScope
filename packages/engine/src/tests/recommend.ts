// Which existing tests are worth running (F09 spec; FR-24, FR-25). Nothing is run.
import type {
  AnalysisReport,
  ChangeKind,
  Impact,
  ReportLimitation,
  Revision,
  TestMapping,
  TestRecommendation,
} from '@cs/contracts';
import { isWholeFile, matchRevisions, renamedPaths } from '../change/match.ts';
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

interface Reason extends Omit<TestRecommendation, 'rank' | 'reason'> {
  revision: Revision;
}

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

/** The entities of a revision where impact starts and its impacts. One that is both is a start. */
function relevantIn(
  revision: Revision,
  graph: DependencyGraph,
  { changes }: ImpactInput,
  impacts: readonly Impact[],
): Map<string, Relevant> {
  const relevant = new Map<string, Relevant>();
  for (const { entityId, distance, inferred, causedBy, ...impact } of impacts) {
    if (impact.revision !== revision) continue;
    const first = graph.node([...causedBy].sort(compare)[0] ?? '')?.entity;
    if (!first) continue;
    const cause = { distance, first, others: causedBy.length - 1 };
    relevant.set(entityId, { distance, inferred, cause });
  }
  for (const each of withImpact(changes.changedEntities)) {
    const id = idIn(revision, each);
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
  Number(a.revision === 'base') - Number(b.revision === 'base') ||
  compare(a.entityId, b.entityId);

/** One revision, with the test files that count: those that are also test files of head. */
interface Side {
  revision: Revision;
  graph: DependencyGraph;
  relevant: ReadonlyMap<string, Relevant>;
  /** The path of each test file in this revision, by its path in head. */
  tests: ReadonlyMap<string, string>;
}

interface Uses {
  /** Each relevant entity that a test uses. */
  uses: Use[];
  /** Every entity that a test uses, by its path in head. */
  linked: ReadonlyMap<string, ReadonlySet<string>>;
}

/** What the tests use in one revision. */
function usesIn({ revision, graph, relevant, tests }: Side): Uses {
  const uses: Use[] = [];
  const linked = new Map<string, ReadonlySet<string>>();
  for (const [testPath, path] of tests) {
    const links = linksOf(graph, path);
    linked.set(testPath, new Set(links.map(({ entityId }) => entityId)));
    for (const link of links) {
      const { entityId, between } = link;
      const found = relevant.get(entityId);
      if (!found) continue;
      const status = found.inferred ? 'inferred' : link.status;
      const distance = found.distance + between;
      uses.push({ testPath, distance, status, entityId, revision, link, cause: found.cause });
    }
  }
  return { uses, linked };
}

/**
 * The uses of both revisions, one for each test and entity: the better one. A use in base of an
 * entity that head has counts only when the test still uses it there.
 */
function bestUses(inBase: Uses, inHead: Uses, headIds: ReadonlyMap<string, string>): Use[] {
  const best = new Map(
    inHead.uses.map((use) => [JSON.stringify([use.testPath, use.entityId]), use]),
  );
  for (const use of inBase.uses) {
    const headId = headIds.get(use.entityId);
    if (headId !== undefined && !inHead.linked.get(use.testPath)?.has(headId)) continue;
    const key = JSON.stringify([use.testPath, headId ?? use.entityId]);
    const held = best.get(key);
    if (!held || compareReasons(use, held) < 0) best.set(key, use);
  }
  return [...best.values()];
}

/**
 * One limitation for each relevant entity outside test code that a test which is not recommended may
 * use: it, or test code that it uses, has an unresolved reference with the entity as a candidate
 * (NFR-06).
 */
function notFollowed(
  { revision, graph, relevant, tests }: Side,
  { linked }: Uses,
  isRecommended: (testPath: string) => boolean,
): ReportLimitation[] {
  const candidates = new Map<string, string[]>();
  for (const { sourceId, candidateTargetIds } of graph.unresolvedReferences) {
    if (graph.node(sourceId)?.entity.layer !== 'test') continue;
    candidates.set(sourceId, [...(candidates.get(sourceId) ?? []), ...candidateTargetIds]);
  }
  const counts = new Map<string, number>();
  for (const [testPath, path] of tests) {
    if (isRecommended(testPath)) continue;
    const own = graph.inFile(path).map(({ id }) => id);
    const sources = [...own, ...(linked.get(testPath) ?? [])];
    for (const id of new Set(sources.flatMap((source) => candidates.get(source) ?? []))) {
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  return [...counts].flatMap(([id, count]) => {
    const entity = graph.node(id)?.entity;
    if (!entity || entity.layer === 'test' || !relevant.has(id)) return [];
    return {
      code: 'POSSIBLE_TESTS_NOT_FOLLOWED',
      message: `Test files that may use ${entity.qualifiedName} in ${revision}, which could not be followed: ${count}.`,
      path: entity.path,
      range: entity.range,
      revisions: [revision],
    };
  });
}

/**
 * The relevant entities that no test reaches, each once: by its ID in head and judged by head, or
 * by base when it has no head side.
 */
function withoutTests(base: Side, head: Side, headIds: ReadonlyMap<string, string>): string[] {
  const inHead = [...base.relevant.keys()].flatMap((id) => headIds.get(id) ?? []);
  const inBase = [...base.relevant.keys()].filter((id) => !headIds.has(id));
  const unreached = ({ graph, tests }: Side, ids: Iterable<string>) => {
    const reached = reachedFrom(graph, [...tests.values()]);
    return [...ids].filter((id) => {
      const entity = graph.node(id)?.entity;
      return entity && entity.layer !== 'test' && entity.kind !== 'package' && !reached.has(id);
    });
  };
  return [
    ...unreached(head, new Set([...head.relevant.keys(), ...inHead])),
    ...unreached(base, inBase),
  ].sort(compare);
}

/**
 * The change of a test file as a reason, by its first changed entity: an entity of the file where
 * impact starts. The file was added when its own entity was.
 */
function ownChange({ revision, graph, relevant }: Side, testPath: string): OwnChange[] {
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
      revision,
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
 * reaches. Base and head are walked apart, so nothing joins links of both.
 */
export function recommendTests(input: ImpactInput, impacts: readonly Impact[]): TestResult {
  const { changes, diff } = input;
  if (changes.changedEntities.length === 0) {
    return { testMappings: [], testRecommendations: [], entitiesWithoutTests: [], limitations: [] };
  }
  const testPaths = new Set(input.head.testFiles.map(({ path }) => path));
  const renames = renamedPaths(diff.files);
  const sideOf = (revision: Revision): Side => {
    const graph = buildGraph(input[revision].index);
    const tests = input[revision].testFiles
      .map(({ path }): [string, string] => [
        revision === 'base' ? (renames.get(path) ?? path) : path,
        path,
      ])
      .filter(([inHead]) => testPaths.has(inHead));
    const relevant = relevantIn(revision, graph, input, impacts);
    return { revision, graph, relevant, tests: new Map(tests) };
  };
  const [base, head] = [sideOf('base'), sideOf('head')];
  const headIds = new Map(
    matchRevisions(input, changes).flatMap((pair): [string, string][] =>
      pair.base && pair.head ? [[pair.base.id, pair.head.id]] : [],
    ),
  );

  const [inBase, inHead] = [usesIn(base), usesIn(head)];
  const uses = bestUses(inBase, inHead, headIds);
  const reasons = [
    ...uses,
    ...[...testPaths].flatMap((testPath) => ownChange(head, testPath)),
  ].sort(compareReasons);
  // The first of each test is its best reason.
  const best = new Map<string, Use | OwnChange>();
  for (const each of reasons) if (!best.has(each.testPath)) best.set(each.testPath, each);

  const isRecommended = (testPath: string) => best.has(testPath);
  // In base only what is not relevant in head, so that each entity is reported once.
  const inBaseOnly = new Map(
    [...base.relevant].filter(([id]) => !head.relevant.has(headIds.get(id) ?? '')),
  );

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
      const { testPath, distance, status, entityId, revision } = each;
      const entity = { base, head }[revision].graph.node(entityId)?.entity;
      if (!entity) return [];
      const reason = each.link
        ? reasonOf(each.link, entity, each.cause, status, revision)
        : ownReason(each.changeKind);
      return { testPath, rank: i + 1, reason, distance, status, entityId };
    }),
    entitiesWithoutTests: withoutTests(base, head, headIds),
    limitations: [
      ...(best.size === 0 ? [whyEmpty(testPaths.size)] : []),
      ...notFollowed({ ...base, relevant: inBaseOnly }, inBase, isRecommended),
      ...notFollowed(head, inHead, isRecommended),
    ],
  };
}

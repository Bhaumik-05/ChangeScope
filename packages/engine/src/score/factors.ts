import type { AnalysisReport, ChangedEntity, Layer } from '@cs/contracts';
import { idIn, startsIn, withImpact } from '../impact/starts.ts';
import type { AffectedEntity, ImpactInput } from '../impact/types.ts';
import { entitiesInCycles } from './cycle.ts';
import { eligibleLinks } from './eligible.ts';
import { hundredthsOf } from './points.ts';
import { type FactorCode, WEIGHTS, type Weight } from './weights.ts';

export type Scores = Pick<
  AnalysisReport,
  'structuralImpactScore' | 'heuristicRiskScore' | 'scoreFactors'
>;

const REVISIONS = ['base', 'head'] as const;
const INTERFACE_KINDS = new Set(['signature', 'route', 'schema']);
const REACHABLE_LAYERS = new Set<Layer>(['client', 'server', 'shared']);

/**
 * The two scores and their eight factors (FR-22), counted as decision 0006 says. `affected` is the
 * combined list of F07. Nothing that the analysis could not do changes a score.
 */
export function scoreChanges(input: ImpactInput, affected: readonly AffectedEntity[]): Scores {
  const changed = withImpact(input.changes.changedEntities);
  const starts = new Set(REVISIONS.flatMap((revision) => startsIn(revision, changed)));
  const isStart = (id: string | undefined) => id !== undefined && starts.has(id);
  // One that was changed itself does not count.
  const counted = affected.filter(({ baseId, headId }) => !isStart(baseId) && !isStart(headId));

  const layers = layersOf(input);
  const layerOf = ({ baseId, headId }: ChangedEntity) => layers.get(headId ?? baseId ?? '');
  const outsideTests = changed.filter((each) => layerOf(each) !== 'test');
  const reached = [...changed.map(layerOf), ...counted.map(({ layer }) => layer)];

  const structural = factorsOf({
    AFFECTED_ENTITIES: counted.length,
    DIRECT_DEPENDENTS: mostDependents(input, changed, counted),
    IMPACT_DISTANCE: counted.reduce(
      (most, { base, head }) => Math.max(most, base?.distance ?? 0, head?.distance ?? 0),
      0,
    ),
    LAYERS_REACHED: new Set(reached.filter((layer) => layer && REACHABLE_LAYERS.has(layer))).size,
  });
  const heuristic = factorsOf({
    STRUCTURAL_IMPACT: structural.score,
    CHANGED_INTERFACES: outsideTests.filter(({ detailKinds }) =>
      detailKinds.some((kind) => INTERFACE_KINDS.has(kind)),
    ).length,
    ADDED_COMPLEXITY: outsideTests.reduce(
      (sum, { complexityChange = 0 }) => sum + complexityChange,
      0,
    ),
    DEPENDENCY_CYCLE: REVISIONS.some((revision) => {
      const inCycles = entitiesInCycles(input[revision].index);
      return startsIn(revision, changed).some((id) => inCycles.has(id));
    })
      ? 1
      : 0,
  });
  return {
    structuralImpactScore: structural.score,
    heuristicRiskScore: heuristic.score,
    scoreFactors: [...structural.factors, ...heuristic.factors],
  };
}

/** The factors of one score in the order given, and their sum. It is added in whole hundredths. */
function factorsOf(values: Partial<Record<FactorCode, number>>) {
  let sum = 0;
  const factors = (Object.keys(values) as FactorCode[]).map((code) => {
    const weight: Weight = WEIGHTS[code];
    const value = values[code] ?? 0;
    const points = hundredthsOf(value, weight);
    sum += points;
    return {
      score: weight.score,
      code,
      value,
      contribution: points / 100,
      maximum: weight.maximum,
    };
  });
  return { score: sum / 100, factors };
}

/** The layer of every entity of both revisions, by ID. */
const layersOf = ({ base, head }: ImpactInput): ReadonlyMap<string, Layer> =>
  new Map([base, head].flatMap(({ index }) => index.entities.map(({ id, layer }) => [id, layer])));

/**
 * The largest number of counted entities that use one changed entity directly. Those of base and
 * head are joined, so one that uses it in both counts once.
 */
function mostDependents(
  input: ImpactInput,
  changed: readonly ChangedEntity[],
  counted: readonly AffectedEntity[],
): number {
  const dependents = new Map(changed.map((each) => [each, new Set<AffectedEntity>()]));
  for (const revision of REVISIONS) {
    const byId = new Map(counted.map((each) => [each[`${revision}Id`], each]));
    const changedById = new Map(changed.map((each) => [idIn(revision, each), each]));
    for (const { sourceId, targetId } of eligibleLinks(input[revision].index)) {
      const user = byId.get(sourceId);
      const target = changedById.get(targetId);
      if (user && target) dependents.get(target)?.add(user);
    }
  }
  return [...dependents.values()].reduce((most, { size }) => Math.max(most, size), 0);
}

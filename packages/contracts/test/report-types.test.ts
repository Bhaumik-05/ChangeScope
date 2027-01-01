import { describe, expect, it } from 'vitest';
import {
  AnalysisReportSchema,
  ChangedEntitySchema,
  EvidencePathSchema,
  ImpactSchema,
  LimitationSchema,
  ReportEntitySchema,
  ReportLimitationSchema,
  ReportUnresolvedReferenceSchema,
  ScoreFactorSchema,
  TestFileSchema,
  TestMappingSchema,
  TestRecommendationSchema,
} from '../src/index.ts';

const baseSha = 'a'.repeat(40);
const headSha = 'c'.repeat(40);
const hash = 'b'.repeat(64);
const range = { startLine: 1, startColumn: 1, endLine: 2, endColumn: 4 };
const key = 'client|client/src/api.ts|function|placeOrder';

const entity = {
  id: `${headSha}:${key}`,
  key,
  kind: 'function',
  name: 'placeOrder',
  qualifiedName: 'placeOrder',
  layer: 'client',
  package: 'client',
  path: 'client/src/api.ts',
  range,
  exported: true,
  complexity: 1,
  contentHash: hash,
};

const endpoint = {
  ...entity,
  id: `${headSha}:server|server/routes/order.ts|endpoint|POST /api/orders`,
  key: 'server|server/routes/order.ts|endpoint|POST /api/orders',
  kind: 'endpoint',
  name: 'POST /api/orders',
  qualifiedName: 'POST /api/orders',
  layer: 'server',
  package: 'server',
  path: 'server/routes/order.ts',
  details: { type: 'endpoint', httpMethod: 'POST', pathTemplate: '/api/orders' },
};

const unresolved = {
  sourceId: entity.id,
  reason: 'AMBIGUOUS_TARGET',
  range,
  candidateTargetIds: [endpoint.id],
};

const step = {
  sourceId: entity.id,
  targetId: endpoint.id,
  type: 'REQUESTS',
  status: 'inferred',
  rule: 'http-literal',
  evidence: [range],
};

const changed = {
  key,
  changeKind: 'modified',
  detailKinds: ['signature'],
  baseId: `${baseSha}:${key}`,
  headId: `${headSha}:${key}`,
  baseRange: range,
  headRange: range,
  complexityChange: 1,
  fallbackReason: 'NO_FINER_MATCH',
};

const impact = {
  entityId: endpoint.id,
  revision: 'head',
  revisionSha: headSha,
  distance: 1,
  inferred: true,
  truncated: false,
  evidencePath: { steps: [step] },
  causedBy: [changed.headId],
};

const testFile = { path: 'server/test/orders.test.ts', framework: 'vitest', package: 'server' };
const mapping = {
  testPath: testFile.path,
  entityId: endpoint.id,
  evidence: range,
  status: 'resolved',
};
const recommendation = {
  testPath: testFile.path,
  rank: 1,
  reason: 'Imports an impacted entity',
  distance: 1,
  status: 'resolved',
  entityId: endpoint.id,
};

const factor = {
  score: 'structural-impact',
  code: 'DIRECT_DEPENDENTS',
  value: 4,
  contribution: 5,
  maximum: 25,
};
const limitation = {
  code: 'TRUNCATED',
  message: 'Traversal stopped.',
  path: 'a.ts',
  range,
  revisions: ['base', 'head'],
};

const report = {
  requestedBaseSha: baseSha,
  effectiveBaseSha: baseSha,
  headSha,
  engineVersion: '0.0.0',
  baseEntities: [{ ...entity, id: `${baseSha}:${key}` }],
  headEntities: [entity, endpoint],
  unresolvedReferences: [unresolved],
  changedEntities: [changed],
  impacts: [impact],
  testFiles: [testFile],
  testMappings: [mapping],
  testRecommendations: [recommendation],
  entitiesWithoutTests: [entity.id],
  structuralImpactScore: 42,
  heuristicRiskScore: 30,
  scoreFactors: [factor],
  limitations: [limitation],
};

describe('AC3 report types: valid and invalid samples', () => {
  it.each([
    ['ReportEntity', ReportEntitySchema, entity],
    ['ReportUnresolvedReference', ReportUnresolvedReferenceSchema, unresolved],
    ['EvidencePath', EvidencePathSchema, { steps: [step] }],
    ['ChangedEntity', ChangedEntitySchema, changed],
    ['Impact', ImpactSchema, impact],
    ['TestFile', TestFileSchema, testFile],
    ['TestMapping', TestMappingSchema, mapping],
    ['TestRecommendation', TestRecommendationSchema, recommendation],
    ['ScoreFactor', ScoreFactorSchema, factor],
    ['ReportLimitation', ReportLimitationSchema, limitation],
    ['AnalysisReport', AnalysisReportSchema, report],
  ] as const)(
    '%s accepts a valid sample, rejects an unknown field and a missing one',
    (_n, schema, sample) => {
      expect(schema.safeParse(sample).success).toBe(true);
      expect(schema.safeParse({ ...sample, extra: 1 }).success).toBe(false);
      const [firstKey] = Object.keys(sample);
      const { [firstKey as keyof typeof sample]: _removed, ...rest } = sample;
      expect(schema.safeParse(rest).success).toBe(false);
    },
  );

  it('keeps an unresolved dependency out of an evidence path', () => {
    expect(
      EvidencePathSchema.safeParse({ steps: [{ ...step, status: 'unresolved' }] }).success,
    ).toBe(false);
  });

  it('closes the change kind and the revision', () => {
    expect(ChangedEntitySchema.safeParse({ ...changed, changeKind: 'renamed' }).success).toBe(
      false,
    );
    expect(ImpactSchema.safeParse({ ...impact, revision: 'middle' }).success).toBe(false);
  });

  it('accepts an added and a deleted entity with one absent side', () => {
    const added = { key, changeKind: 'added', detailKinds: [], headId: changed.headId };
    const deleted = { key, changeKind: 'deleted', detailKinds: [], baseId: changed.baseId };
    expect(ChangedEntitySchema.safeParse(added).success).toBe(true);
    expect(ChangedEntitySchema.safeParse(deleted).success).toBe(true);
  });

  it('rejects a distance below 1, a rank below 1 and a score outside 0 to 100', () => {
    expect(ImpactSchema.safeParse({ ...impact, distance: 0 }).success).toBe(false);
    expect(TestRecommendationSchema.safeParse({ ...recommendation, rank: 0 }).success).toBe(false);
    expect(AnalysisReportSchema.safeParse({ ...report, structuralImpactScore: 101 }).success).toBe(
      false,
    );
    expect(AnalysisReportSchema.safeParse({ ...report, heuristicRiskScore: -1 }).success).toBe(
      false,
    );
  });

  it('requires an impact to name at least one cause', () => {
    expect(ImpactSchema.safeParse({ ...impact, causedBy: [] }).success).toBe(false);
  });

  // The schema cannot tell an ID from a key, so this checks the sample that shows the meaning.
  it('F07 AC11: names a cause by the ID of a changed entity in the revision of the impact', () => {
    expect(impact.causedBy).toEqual([changed.headId]);
  });
});

describe('F08 AC23 score factors and limitations of a report', () => {
  /** Checked alone and inside a report, so the report cannot use a looser shape. */
  const accepts = (field: 'scoreFactors' | 'limitations', sample: object): boolean => {
    const schema = field === 'scoreFactors' ? ScoreFactorSchema : ReportLimitationSchema;
    const alone = schema.safeParse(sample).success;
    const inReport = AnalysisReportSchema.safeParse({ ...report, [field]: [sample] }).success;
    expect(inReport).toBe(alone);
    return alone;
  };

  it('accepts both scores and rejects an unknown one', () => {
    expect(accepts('scoreFactors', factor)).toBe(true);
    expect(accepts('scoreFactors', { ...factor, score: 'heuristic-risk' })).toBe(true);
    expect(accepts('scoreFactors', { ...factor, score: 'ml-risk' })).toBe(false);
  });

  it('accepts a contribution from 0 to the maximum only', () => {
    expect(accepts('scoreFactors', { ...factor, contribution: 0 })).toBe(true);
    expect(accepts('scoreFactors', { ...factor, contribution: 25 })).toBe(true);
    expect(accepts('scoreFactors', { ...factor, contribution: -0.01 })).toBe(false);
    expect(accepts('scoreFactors', { ...factor, contribution: 25.01 })).toBe(false);
  });

  it('accepts a measured value below 0 and above the divisor', () => {
    expect(accepts('scoreFactors', { ...factor, value: -3, contribution: 0 })).toBe(true);
    expect(accepts('scoreFactors', { ...factor, value: 80, contribution: 25 })).toBe(true);
  });

  it.each([[['base']], [['head']], [['base', 'head']]])('accepts the revisions %j', (revisions) => {
    expect(accepts('limitations', { ...limitation, revisions })).toBe(true);
  });

  it.each([[[]], [['base', 'base']], [['head', 'head']], [['head', 'base']], [['middle']]])(
    'rejects the revisions %j',
    (revisions) => {
      expect(accepts('limitations', { ...limitation, revisions })).toBe(false);
    },
  );

  it('accepts a limitation without revisions, and keeps them out of the index', () => {
    const { revisions: _removed, ...plain } = limitation;
    expect(accepts('limitations', plain)).toBe(true);
    expect(LimitationSchema.safeParse(plain).success).toBe(true);
    expect(LimitationSchema.safeParse(limitation).success).toBe(false);
  });
});

describe('F09 AC23 tests of a report', () => {
  it('rejects a report without entitiesWithoutTests, and accepts an empty list', () => {
    const { entitiesWithoutTests: _removed, ...rest } = report;
    expect(AnalysisReportSchema.safeParse(rest).success).toBe(false);
    expect(AnalysisReportSchema.safeParse({ ...rest, entitiesWithoutTests: [] }).success).toBe(
      true,
    );
  });

  it('accepts only entity IDs in entitiesWithoutTests', () => {
    for (const entitiesWithoutTests of [[''], [entity], entity.id]) {
      expect(AnalysisReportSchema.safeParse({ ...report, entitiesWithoutTests }).success).toBe(
        false,
      );
    }
  });

  it('rejects a recommendation without entityId, alone and in a report', () => {
    const { entityId: _removed, ...rest } = recommendation;
    for (const sample of [rest, { ...rest, entityId: '' }]) {
      expect(TestRecommendationSchema.safeParse(sample).success).toBe(false);
      expect(
        AnalysisReportSchema.safeParse({ ...report, testRecommendations: [sample] }).success,
      ).toBe(false);
    }
  });
});

const FORBIDDEN = ['signature', 'expression', 'body', 'snippet', 'comment'] as const;

/** Every object in the value, as a path of keys, so each can be changed in a copy. */
function objectPaths(value: unknown, path: (string | number)[] = []): (string | number)[][] {
  if (Array.isArray(value)) {
    return value.flatMap((item, i) => objectPaths(item, [...path, i]));
  }
  if (value !== null && typeof value === 'object') {
    return [path, ...Object.entries(value).flatMap(([k, v]) => objectPaths(v, [...path, k]))];
  }
  return [];
}

function withField(root: unknown, path: (string | number)[], field: string): unknown {
  const copy = structuredClone(root) as Record<string | number, unknown>;
  let target: Record<string | number, unknown> = copy;
  for (const step of path) target = target[step] as Record<string | number, unknown>;
  target[field] = { text: 'copied source', truncated: false };
  return copy;
}

describe('AC10 no copied source in a report', () => {
  const paths = objectPaths(report);

  it('walks every kind of nested object in the sample', () => {
    for (const [name, value] of Object.entries(report)) {
      if (Array.isArray(value)) expect(value.length, name).toBeGreaterThan(0);
    }
    expect(report.impacts[0]?.evidencePath.steps.length).toBeGreaterThan(0);
    expect(report.headEntities.some((e) => 'details' in e)).toBe(true);
    expect(AnalysisReportSchema.safeParse(report).success).toBe(true);
  });

  it.each(FORBIDDEN)('rejects a %s field added to any object', (field) => {
    for (const path of paths) {
      const result = AnalysisReportSchema.safeParse(withField(report, path, field));
      expect(result.success, `${field} at ${path.join('.') || 'root'}`).toBe(false);
    }
  });

  it('rejects the index shapes that carry source fragments', () => {
    expect(
      AnalysisReportSchema.safeParse({
        ...report,
        headEntities: [{ ...entity, signature: { text: '(a)', truncated: false } }],
      }).success,
    ).toBe(false);
    expect(
      AnalysisReportSchema.safeParse({
        ...report,
        unresolvedReferences: [{ ...unresolved, expression: { text: 'x()', truncated: false } }],
      }).success,
    ).toBe(false);
  });
});

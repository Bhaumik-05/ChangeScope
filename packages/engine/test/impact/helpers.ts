import {
  type Dependency,
  type DependencyType,
  type Entity,
  type Impact,
  ImpactSchema,
  type RepositoryIndex,
  type UnresolvedReference,
} from '@cs/contracts';
import { expect } from 'vitest';
import { analyzeImpact, type ImpactInput, type ImpactLimits } from '../../src/index.ts';

/** A comparison of two indexes that are written by hand, with what is changed between them. */
export function comparisonOf(
  base: RepositoryIndex,
  head: RepositoryIndex,
  changedEntities: ImpactInput['changes']['changedEntities'],
): ImpactInput {
  const revision = (index: RepositoryIndex) => ({
    index,
    parsed: [],
    texts: new Map(),
    testFiles: [],
  });
  return {
    base: revision(base),
    head: revision(head),
    diff: { files: [], limitations: [] },
    changes: { changedEntities, limitations: [] },
  };
}

export const BASE = 'a'.repeat(40);
export const HEAD = 'b'.repeat(40);

/** A function whose ID is the SHA and its name. The layer is `test` when the name starts so. */
export function entityOf(sha: string, name: string): Entity {
  return {
    id: `${sha}:${name}`,
    key: name,
    kind: 'function',
    name,
    qualifiedName: name,
    layer: name.startsWith('test') ? 'test' : 'server',
    package: '.',
    path: `${name}.js`,
    range: { startLine: 1, startColumn: 1, endLine: 1, endColumn: 9 },
    exported: true,
    contentHash: name,
  };
}

/** The index of links such as `a -> b` (resolved) and `a ~> b REFERENCES` (inferred). */
function indexOfLinks(commitSha: string, links: readonly string[], alone: readonly string[]) {
  const names = new Set(alone);
  const dependencies = links.map((link): Dependency => {
    const [source = '', arrow, target = '', type = 'CALLS'] = link.split(' ');
    names.add(source).add(target);
    return {
      sourceId: `${commitSha}:${source}`,
      targetId: `${commitSha}:${target}`,
      type: type as DependencyType,
      status: arrow === '~>' ? 'inferred' : 'resolved',
      rule: 'by-hand',
      evidence: [],
    };
  });
  return {
    commitSha,
    engineVersion: 'test',
    files: [],
    entities: [...names].map((name) => entityOf(commitSha, name)),
    dependencies,
    unresolvedReferences: [],
    externalCallCount: 0,
    diagnostics: [],
  } satisfies RepositoryIndex;
}

/**
 * A comparison where the named entities are modified. Both revisions have these links, unless head
 * has its own.
 */
export function linked(
  links: readonly string[],
  changed: readonly string[],
  headLinks = links,
): ImpactInput {
  return comparisonOf(
    indexOfLinks(BASE, links, changed),
    indexOfLinks(HEAD, headLinks, changed),
    changed.map((key) => ({
      key,
      changeKind: 'modified',
      detailKinds: ['body'],
      baseId: `${BASE}:${key}`,
      headId: `${HEAD}:${key}`,
    })),
  );
}

/** Adds references without a proven target, written as `caller ? candidate other`, and their callers. */
export function withReferences(
  input: ImpactInput,
  inBase: readonly string[],
  inHead = inBase,
): ImpactInput {
  const added = (index: RepositoryIndex, references: readonly string[]): RepositoryIndex => ({
    ...index,
    entities: [
      ...new Map(
        [
          ...references.map((each) => entityOf(index.commitSha, each.split(' ')[0] ?? '')),
          ...index.entities,
        ].map((entity) => [entity.id, entity]),
      ).values(),
    ],
    unresolvedReferences: references.map((reference, i): UnresolvedReference => {
      const [source, , ...candidates] = reference.split(' ');
      return {
        sourceId: `${index.commitSha}:${source}`,
        expression: { text: 'x.y()', truncated: false },
        reason: 'ambiguous',
        range: { startLine: i + 1, startColumn: 1, endLine: i + 1, endColumn: 6 },
        candidateTargetIds: candidates.map((name) => `${index.commitSha}:${name}`),
      };
    }),
  });
  return {
    ...input,
    base: { ...input.base, index: added(input.base.index, inBase) },
    head: { ...input.head, index: added(input.head.index, inHead) },
  };
}

const withoutSha = (id: string) => id.slice(id.indexOf(':') + 1);

/**
 * An impact as its path from the affected entity to the change, and its causes:
 * `user -> a ~> changed (changed, other)`. Keys lose their package and kind.
 */
export function written({ entityId, evidencePath, causedBy }: Impact): string {
  const name = (id: string) =>
    withoutSha(id).replace(/^[^|]*\|([^|]*)\|([^|]*)\|/, (_all, path, kind) =>
      kind === 'file' ? 'file ' : `${path}:`,
    );
  const steps = evidencePath.steps
    .toReversed()
    .map((s) => ` ${s.status === 'inferred' ? '~>' : '->'} ${name(s.targetId)}`);
  return `${name(entityId)}${steps.join('')} (${causedBy.map(name).join(', ')})`;
}

/** The impacts of one revision, written. */
export const rowsIn = (revision: Impact['revision'], impacts: readonly Impact[]) =>
  impacts.filter((impact) => impact.revision === revision).map(written);

/** The path of an impact is one chain, from a cause to the entity, in one revision (AC5). */
function checkImpact(impact: Impact, { base, head }: ImpactInput) {
  const sha = (impact.revision === 'base' ? base : head).index.commitSha;
  const { steps } = impact.evidencePath;

  expect(ImpactSchema.safeParse(impact).success).toBe(true);
  expect(impact.revisionSha).toBe(sha);
  expect(steps).toHaveLength(impact.distance);
  expect(impact.causedBy).toContain(steps[0]?.targetId);
  expect(steps.at(-1)?.sourceId).toBe(impact.entityId);
  for (const [i, step] of steps.entries()) {
    if (i > 0) expect(step.targetId).toBe(steps[i - 1]?.sourceId);
  }
  const ids = [
    impact.entityId,
    ...impact.causedBy,
    ...steps.flatMap((s) => [s.sourceId, s.targetId]),
  ];
  for (const id of ids) expect(id.startsWith(`${sha}:`)).toBe(true);
  expect(impact.inferred).toBe(steps.some((step) => step.status === 'inferred'));
}

/** Analyzes the impact, and checks what holds for every impact of every test. */
export function analyze(input: ImpactInput, limits?: Partial<ImpactLimits>) {
  const result = analyzeImpact(input, limits);
  for (const impact of result.impacts) checkImpact(impact, input);
  return result;
}

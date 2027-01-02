import type { Dependency, Entity, Range, UnresolvedReference } from '@cs/contracts';
import { describe, expect, it } from 'vitest';
import { applyEdits } from '../src/pipelines/apply-edits.ts';
import { runStages } from '../src/pipelines/run-indexing.ts';
import type { Edits, ResolverOutput, Stages } from '../src/pipelines/stages.ts';

// F11 T2: what a resolver replaces in the results of earlier stages. AC29 (references follow).

const sha = 'a'.repeat(40);
const id = (kind: string, name: string) => `${sha}:.|a.ts|${kind}|${name}`;
const at = (line: number): Range => ({
  startLine: line,
  startColumn: 1,
  endLine: line,
  endColumn: 5,
});

function entity(kind: Entity['kind'], name: string, line: number): Entity {
  return {
    id: id(kind, name),
    key: `.|a.ts|${kind}|${name}`,
    kind,
    name: name.replace(/#\d+$/, ''),
    qualifiedName: name.replace(/#\d+$/, ''),
    layer: 'server',
    package: '.',
    path: 'a.ts',
    range: at(line),
    exported: false,
    contentHash: `hash:${line}`,
  };
}

const link = (source: string, target: string, evidence: Range[], type = 'REFERENCES') =>
  ({
    sourceId: source,
    targetId: target,
    type: type as Dependency['type'],
    status: 'resolved',
    rule: 'reference',
    evidence,
  }) satisfies Dependency;

const unresolved = (source: string, line: number, candidates: string[] = []) =>
  ({
    sourceId: source,
    expression: { text: 'x()', truncated: false },
    reason: 'ambiguous',
    range: at(line),
    candidateTargetIds: candidates,
  }) as unknown as UnresolvedReference;

const output = (part: Partial<ResolverOutput>): ResolverOutput => ({
  dependencies: [],
  unresolvedReferences: [],
  externalCallCount: 0,
  limitations: [],
  ...part,
});

const edits = (part: Partial<Edits>): Edits => ({
  entities: [],
  evidence: [],
  unresolvedReferences: [],
  ...part,
});

const use = entity('function', 'use', 1);
const order = entity('variable', 'order', 2);
const again = entity('variable', 'order#2', 3);

/** Two variables named `order`, a function that uses them, and one reference that names both. */
function results() {
  return {
    parse: {
      entities: [use, order, again],
      limitations: [],
      files: [
        {
          path: 'a.ts',
          grammar: 'typescript' as const,
          imports: [],
          exports: [],
          references: [],
          names: [use, order, again].map((e) => ({ entityId: e.id, range: e.range })),
        },
      ],
    },
    earlier: [
      output({
        dependencies: [
          link(use.id, order.id, [at(10)]),
          link(use.id, order.id, [at(11)]),
          link(use.id, order.id, [at(10)], 'CALLS'),
          link(order.id, again.id, [at(12)]),
        ],
        unresolvedReferences: [
          unresolved(use.id, 20, [order.id, again.id]),
          unresolved(again.id, 21),
        ],
      }),
    ],
  };
}

describe('applyEdits', () => {
  it('puts an entity in the place of another wherever it is named', () => {
    // The first `order` becomes a schema, so the second is the only variable left of that name.
    const schema = entity('schema', 'order', 2);
    const only = { ...again, id: order.id, key: order.key };
    const { parse, earlier } = applyEdits(
      edits({
        entities: [
          { id: order.id, by: schema },
          { id: again.id, by: only },
        ],
      }),
      results(),
    );

    expect(parse.entities).toEqual([use, schema, only]);
    expect(parse.files[0]?.names.map((n) => n.entityId)).toEqual([use.id, schema.id, order.id]);
    expect(earlier[0]?.dependencies).toEqual([
      link(use.id, schema.id, [at(10)]),
      link(use.id, schema.id, [at(11)]),
      link(use.id, schema.id, [at(10)], 'CALLS'),
      link(schema.id, order.id, [at(12)]),
    ]);
    expect(earlier[0]?.unresolvedReferences).toEqual([
      unresolved(use.id, 20, [schema.id, order.id]),
      unresolved(order.id, 21),
    ]);
  });

  it('replaces an entity that an earlier resolver added', () => {
    const endpoint = entity('function', 'inline', 5);
    const hashed = { ...endpoint, contentHash: 'other' };
    const { earlier } = applyEdits(edits({ entities: [{ id: endpoint.id, by: hashed }] }), {
      ...results(),
      earlier: [output({ entities: [endpoint] }), output({})],
    });

    expect(earlier[0]?.entities).toEqual([hashed]);
  });

  it('takes one use out of a link, and keeps the link for its other uses', () => {
    const taken = { sourceId: use.id, targetId: order.id, type: 'REFERENCES' as const };
    const first = applyEdits(edits({ evidence: [{ ...taken, range: at(10) }] }), results());

    // The call at the same place is another link.
    expect(first.earlier[0]?.dependencies).toEqual([
      link(use.id, order.id, [at(11)]),
      link(use.id, order.id, [at(10)], 'CALLS'),
      link(order.id, again.id, [at(12)]),
    ]);

    const merged = {
      ...results(),
      earlier: [output({ dependencies: [link(use.id, order.id, [at(10), at(11)])] })],
    };
    const second = applyEdits(edits({ evidence: [{ ...taken, range: at(11) }] }), merged);
    expect(second.earlier[0]?.dependencies).toEqual([link(use.id, order.id, [at(10)])]);
  });

  it('removes an unresolved reference and no other', () => {
    const { earlier } = applyEdits(
      edits({
        unresolvedReferences: [{ sourceId: again.id, reason: 'ambiguous', range: at(21) }],
      }),
      results(),
    );

    expect(earlier[0]?.unresolvedReferences).toEqual([
      unresolved(use.id, 20, [order.id, again.id]),
    ]);
  });

  it('reads the names of a list of edits as they were before it', () => {
    const schema = entity('schema', 'order', 2);
    const { earlier } = applyEdits(
      edits({
        entities: [{ id: order.id, by: schema }],
        evidence: [{ sourceId: order.id, targetId: again.id, type: 'REFERENCES', range: at(12) }],
        unresolvedReferences: [{ sourceId: use.id, reason: 'ambiguous', range: at(20) }],
      }),
      results(),
    );

    expect(earlier[0]?.dependencies.map((d) => d.targetId)).toEqual(Array(3).fill(schema.id));
    expect(earlier[0]?.unresolvedReferences).toEqual([unresolved(again.id, 21)]);
  });

  it('takes the names and additions of a file that was read again', () => {
    const model = entity('model', 'Order', 4);
    const names = [{ entityId: model.id, range: model.range }];
    const additions = [{ kind: 'model' as const, declaredAt: 6 }];
    const { parse } = applyEdits(edits({ files: [{ path: 'a.ts', names, additions }] }), results());

    expect(parse.files).toEqual([{ ...results().parse.files[0], names, additions }]);
  });

  it('leaves what it is given as it was', () => {
    const given = results();
    applyEdits(
      edits({
        entities: [{ id: order.id, by: entity('schema', 'order', 2) }],
        evidence: [{ sourceId: use.id, targetId: order.id, type: 'REFERENCES', range: at(10) }],
        unresolvedReferences: [{ sourceId: again.id, reason: 'ambiguous', range: at(21) }],
      }),
      given,
    );

    expect(given).toEqual(results());
  });

  const evidence = {
    sourceId: use.id,
    targetId: order.id,
    type: 'REFERENCES' as const,
    range: at(10),
  };
  const reference = { sourceId: again.id, reason: 'ambiguous', range: at(21) };
  const schema = entity('schema', 'order', 2);
  it.each<[string, Partial<Edits>]>([
    ['an entity', { entities: [{ id: id('variable', 'other'), by: schema }] }],
    [
      'an entity that is replaced twice',
      {
        entities: [
          { id: order.id, by: schema },
          { id: order.id, by: schema },
        ],
      },
    ],
    ['the source of a use', { evidence: [{ ...evidence, sourceId: again.id }] }],
    ['the type of a use', { evidence: [{ ...evidence, type: 'IMPORTS' }] }],
    ['the place of a use', { evidence: [{ ...evidence, range: at(12) }] }],
    ['the place of a reference', { unresolvedReferences: [{ ...reference, range: at(20) }] }],
    ['a file', { files: [{ path: 'b.ts', names: [], additions: [] }] }],
    ['the reason of a reference', { unresolvedReferences: [{ ...reference, reason: 'other' }] }],
  ])('refuses an edit that names what is not there: %s', (_, part) => {
    expect(() => applyEdits(edits(part), results())).toThrowError(
      expect.objectContaining({ code: 'INVALID_STAGE_OUTPUT' }),
    );
  });
});

describe('a run with edits', () => {
  const stages = (resolvers: Stages['resolvers']): Stages => ({
    snapshot: () => ({
      commitSha: sha,
      files: [],
      parsable: [],
      packages: [],
      testFiles: [],
      configFiles: [],
      limitations: [],
    }),
    parse: async () => results().parse,
    resolvers,
  });
  const request = { repositoryPath: 'r', ref: 'main' };
  const schema = entity('schema', 'order', 2);
  const only = { ...again, id: order.id, key: order.key };
  const replace = edits({
    entities: [
      { id: order.id, by: schema },
      { id: again.id, by: only },
    ],
  });

  it('applies them after each resolver, and leaves no dangling dependency (AC29)', async () => {
    const seen: string[][] = [];
    const revision = await runStages(
      stages([
        () => results().earlier[0] as ResolverOutput,
        () =>
          output({ edits: replace, dependencies: [link(use.id, schema.id, [at(30)], 'READS')] }),
        ({ parse, earlier }) => {
          seen.push(
            parse.entities.map((e) => e.id),
            earlier.flatMap((o) => o.dependencies.map((d) => d.targetId)),
          );
          return output({});
        },
      ]),
      request,
    );

    expect(seen).toEqual([
      [use.id, schema.id, order.id],
      [schema.id, schema.id, schema.id, order.id, schema.id],
    ]);
    const { index, parsed } = revision;
    expect(index.entities.map((e) => e.id).sort()).toEqual([use.id, schema.id, order.id].sort());
    expect(index.diagnostics).toEqual([]);
    expect(
      index.unresolvedReferences.find((u) => u.sourceId === use.id)?.candidateTargetIds,
    ).toEqual([schema.id, order.id].sort());
    expect(parsed[0]?.names.map((n) => n.entityId)).toEqual([use.id, schema.id, order.id]);
  });

  it('runs every resolver again, on the first results, when one asks for it', async () => {
    const calls: string[] = [];
    const revision = await runStages(
      stages([
        ({ parse }) => {
          calls.push(`first ${parse.entities[1]?.kind}`);
          return output({ externalCallCount: 1 });
        },
        () => output({ edits: replace }),
        ({ parse }) => {
          calls.push(`last ${parse.entities[1]?.kind}`);
          return output({ externalCallCount: 1, runAgain: calls.length < 3 });
        },
      ]),
      request,
    );

    expect(calls).toEqual(['first variable', 'last schema', 'first variable', 'last schema']);
    expect(revision.index.externalCallCount).toBe(2);
  });
});

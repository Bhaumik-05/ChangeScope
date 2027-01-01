import {
  ChangeScopeError,
  type Dependency,
  type RepositoryIndex,
  RepositoryIndexSchema,
} from '@cs/contracts';
import { describe, expect, it } from 'vitest';
import * as engine from '../src/index.ts';
import { runIndexing } from '../src/pipelines/run-indexing.ts';
import type {
  ParseResult,
  Resolver,
  ResolverOutput,
  SnapshotResult,
  Stages,
} from '../src/pipelines/stages.ts';
import { BASE_SHA, readExpected, stagesFromExpected } from './helpers/from-expected.ts';

// F05 T7: runIndexing with injected fake stages built from the hand-written base data.
// AC13 and AC14.

const expected = readExpected();
const request = { repositoryPath: 'a-repository', ref: 'main' };

const groups: Record<string, Dependency['type'][]> = {
  js: ['IMPORTS', 'CALLS', 'REFERENCES', 'RENDERS', 'USES_HOOK'],
  styles: ['LOADS_SCRIPT', 'LOADS_STYLE', 'USES_STYLE'],
  server: ['REQUESTS', 'HANDLED_BY', 'USES_MIDDLEWARE', 'READS', 'WRITES', 'USES_SCHEMA'],
};

interface Fakes {
  stages: Stages;
  calls: string[];
  seen: {
    snapshotRequest?: unknown;
    parseInput?: SnapshotResult;
    resolverInputs: { snapshot: SnapshotResult; parse: ParseResult; earlier: ResolverOutput[] }[];
    outputs: ResolverOutput[];
  };
}

/** Fake stages that hand out the hand-written base data and record how they were called. */
function fakes(): Fakes {
  const data = stagesFromExpected('base');
  const [all] = data.resolvers;
  if (all === undefined) throw new Error('The helper makes one resolver.');
  const calls: string[] = [];
  const seen: Fakes['seen'] = { resolverInputs: [], outputs: [] };
  const resolver =
    (name: string, types: Dependency['type'][]): Resolver =>
    (input) => {
      calls.push(`resolver:${name}`);
      seen.resolverInputs.push({ ...input, earlier: [...input.earlier] });
      const output: ResolverOutput = {
        dependencies: all.dependencies.filter((d) => types.includes(d.type)),
        unresolvedReferences: [],
        externalCallCount: 0,
        limitations: [],
      };
      seen.outputs.push(output);
      return output;
    };
  return {
    calls,
    seen,
    stages: {
      snapshot: (req) => {
        calls.push('snapshot');
        seen.snapshotRequest = req;
        return data.snapshot;
      },
      parse: async (snapshot) => {
        calls.push('parse');
        seen.parseInput = snapshot;
        // Later than any synchronous step, so a resolver that did not wait would be recorded first.
        await new Promise((done) => setImmediate(done));
        calls.push('parsed');
        return data.parse;
      },
      resolvers: Object.entries(groups).map(([name, types]) => resolver(name, types)),
    },
  };
}

const keyOf = (index: RepositoryIndex, id: string) => id.slice(`${index.commitSha}:`.length);

describe('runIndexing with fake stages (AC13)', () => {
  it('runs snapshot, parse, then each resolver in order, each given the earlier outputs', async () => {
    const { stages, calls, seen } = fakes();
    const index = await runIndexing(stages, request);

    expect(calls).toEqual([
      'snapshot',
      'parse',
      'parsed',
      'resolver:js',
      'resolver:styles',
      'resolver:server',
    ]);
    expect(seen.parseInput?.commitSha).toBe(BASE_SHA);
    const snapshot = seen.parseInput as SnapshotResult;
    for (const input of seen.resolverInputs) {
      expect(input.snapshot).toBe(snapshot);
      expect(input.parse.entities).toHaveLength(30);
    }
    expect(seen.resolverInputs.map((i) => i.earlier.length)).toEqual([0, 1, 2]);
    expect(seen.resolverInputs[1]?.earlier[0]).toBe(seen.outputs[0]);
    expect(seen.resolverInputs[2]?.earlier).toEqual([seen.outputs[0], seen.outputs[1]]);
    expect(index.commitSha).toBe(BASE_SHA);
  });

  it('needs only a repository path and a ref', async () => {
    const { stages, seen } = fakes();
    await runIndexing(stages, request);
    expect(Object.keys(seen.snapshotRequest as object).sort()).toEqual(['ref', 'repositoryPath']);
    expect(seen.snapshotRequest).toEqual(request);
  });

  it('returns an index equal to expected.json, with no unresolved references', async () => {
    const index = await runIndexing(fakes().stages, request);
    expect(RepositoryIndexSchema.safeParse(index).success).toBe(true);
    expect(index.entities.map((e) => e.key).sort()).toEqual([...expected.base.entities].sort());
    const rows = index.dependencies.map(
      (d) => `${keyOf(index, d.sourceId)}|${d.type}|${keyOf(index, d.targetId)}|${d.status}`,
    );
    const want = expected.base.dependencies.map(
      (d) => `${d.source}|${d.type}|${d.target}|${d.status}`,
    );
    expect(index.dependencies).toHaveLength(26);
    expect(rows.sort()).toEqual(want.sort());
    expect(index.unresolvedReferences).toEqual([]);
  });

  it('stops with the same error from any stage and returns no index', async () => {
    const boom = new ChangeScopeError('GIT_FAILED', 'The tree could not be read.');
    const cases: [string, (f: Fakes) => void, string[]][] = [
      [
        'snapshot',
        (f) => {
          f.stages.snapshot = () => {
            throw boom;
          };
        },
        [],
      ],
      [
        'parse',
        (f) => {
          f.stages.parse = () => Promise.reject(boom);
        },
        ['snapshot'],
      ],
      [
        'resolver',
        (f) => {
          f.stages.resolvers = [
            f.stages.resolvers[0] as Resolver,
            () => {
              throw boom;
            },
            f.stages.resolvers[2] as Resolver,
          ];
        },
        ['snapshot', 'parse', 'parsed', 'resolver:js'],
      ],
    ];
    for (const [name, change, ran] of cases) {
      const f = fakes();
      change(f);
      let thrown: unknown;
      let result: unknown;
      try {
        result = await runIndexing(f.stages, request);
      } catch (error) {
        thrown = error;
      }
      expect(thrown, name).toBe(boom);
      expect(result, name).toBeUndefined();
      expect(f.calls, name).toEqual(ran);
    }
  });
});

describe('runIndexing with limitations and without files (AC14)', () => {
  const MARKER = 'UNIQUE-MARKER-9f3c1a7e-never-in-an-index';

  it('keeps stage limitations sorted and never lets file text into the index', async () => {
    const { stages } = fakes();
    const snapshot = stages.snapshot;
    stages.snapshot = async (req) => {
      const result = await snapshot(req);
      return {
        ...result,
        parsable: result.parsable.map((f) => ({ ...f, text: `const secret = '${MARKER}';` })),
      };
    };
    const parse = stages.parse;
    stages.parse = async (given) => {
      expect(given.parsable.every((f) => f.text.includes(MARKER))).toBe(true);
      return {
        ...(await parse(given)),
        limitations: [
          { code: 'PARSE_ERROR', message: 'Syntax error.', path: 'client/src/b.ts' },
          {
            code: 'INLINE_CODE_NOT_ANALYZED',
            message: 'Inline script.',
            path: 'client/index.html',
          },
        ],
      };
    };
    const index = await runIndexing(stages, request);
    const json = JSON.stringify(index);

    expect(json).not.toContain(MARKER);
    expect(json).not.toContain('const secret');
    expect(index.diagnostics).toEqual([
      { code: 'INLINE_CODE_NOT_ANALYZED', message: 'Inline script.', path: 'client/index.html' },
      { code: 'PARSE_ERROR', message: 'Syntax error.', path: 'client/src/b.ts' },
    ]);
    expect(index.entities).toHaveLength(30);
  });

  it('gives a valid empty index with the limitation when no file is returned', async () => {
    const limitation = { code: 'NO_SUPPORTED_FILES', message: 'The tree has no supported file.' };
    const stages: Stages = {
      snapshot: () => ({
        commitSha: BASE_SHA,
        files: [],
        parsable: [],
        packages: [],
        testFiles: [],
        configFiles: [],
        limitations: [limitation],
      }),
      parse: async () => ({ entities: [], limitations: [], files: [] }),
      resolvers: [
        () => ({
          dependencies: [],
          unresolvedReferences: [],
          externalCallCount: 0,
          limitations: [],
        }),
      ],
    };
    const index = await runIndexing(stages, request);
    expect(RepositoryIndexSchema.safeParse(index).success).toBe(true);
    expect(index.files).toEqual([]);
    expect(index.entities).toEqual([]);
    expect(index.diagnostics).toEqual([limitation]);
  });

  it('does not stop for a limitation from any stage', async () => {
    const { stages, calls } = fakes();
    const note = { code: 'X', message: 'a note' };
    const [js, ...more] = stages.resolvers;
    stages.resolvers = [(input) => ({ ...(js as Resolver)(input), limitations: [note] }), ...more];
    const index = await runIndexing(stages, request);
    expect(calls).toHaveLength(6);
    expect(index.diagnostics).toEqual([note]);
  });
});

describe('runIndexing with an awaited snapshot stage (F02 AC18, AC13)', () => {
  it('gives the same index for a snapshot that is a promise and one that is a value', async () => {
    const plain = fakes();
    const promised = fakes();
    const snapshot = promised.stages.snapshot;
    promised.stages.snapshot = async (req) => snapshot(req);

    const fromValue = await runIndexing(plain.stages, request);
    const fromPromise = await runIndexing(promised.stages, request);

    expect(JSON.stringify(fromPromise)).toBe(JSON.stringify(fromValue));
    expect(promised.calls).toEqual(plain.calls);
    // Parse and the resolvers are given the snapshot itself, not the promise.
    expect(promised.seen.parseInput?.commitSha).toBe(BASE_SHA);
    for (const input of promised.seen.resolverInputs) {
      expect(input.snapshot).toBe(promised.seen.parseInput);
    }
  });

  it('stops with the same error when the snapshot promise is rejected', async () => {
    const boom = new ChangeScopeError('GIT_FAILED', 'The tree could not be read.');
    const { stages, calls } = fakes();
    stages.snapshot = () => Promise.reject(boom);

    await expect(runIndexing(stages, request)).rejects.toBe(boom);
    expect(calls).toEqual([]);
  });

  it('never lets the text of a configuration file into the index', async () => {
    const marker = 'UNIQUE-MARKER-5b2e8d04-configuration-text';
    const { stages, seen } = fakes();
    const snapshot = stages.snapshot;
    stages.snapshot = async (req) => ({
      ...(await snapshot(req)),
      testFiles: [],
      configFiles: [{ path: 'client/tsconfig.json', text: `{ "${marker}": true }` }],
    });

    const index = await runIndexing(stages, request);

    expect(seen.parseInput?.configFiles[0]?.text).toContain(marker);
    expect(JSON.stringify(index)).not.toContain(marker);
  });
});

describe('the engine entry point', () => {
  it('exports runIndexing and indexRepository', () => {
    expect(typeof engine.runIndexing).toBe('function');
    expect(typeof engine.indexRepository).toBe('function');
  });
});

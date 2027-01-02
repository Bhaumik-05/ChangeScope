import { describe, expect, it } from 'vitest';
import { parseSources } from '../../src/parse/parse-sources.ts';
import { runIndexing } from '../../src/pipelines/run-indexing.ts';
import type { ResolverOutput, Stages } from '../../src/pipelines/stages.ts';
import { type ScriptContext, type ScriptStep, scriptResolvers } from '../../src/resolve/context.ts';
import { linkScripts } from '../../src/resolve/resolve-scripts.ts';
import { commitSha, file } from './helpers.ts';

// F11 T2: F04 and the resolvers after it share one compiler program. Choice 4 of the plan: a file
// that overflows the compiler's stack in any of them is left out of all, and is reported once.

const files = [
  file('a.ts', `import { b } from './b';\nexport function a() { b(); }\n`),
  file('b.ts', `export function b() {}\n`),
  file('deep.ts', `import { b } from './b';\nexport function deep() { b(); }\n`),
];

const stages = (steps: ScriptStep[]): Stages => ({
  snapshot: () => ({
    commitSha,
    files: files.map(({ path }) => ({
      path,
      package: '.',
      fileType: 'ts',
      role: 'source',
      roleEvidence: [],
      contentHash: path,
    })),
    parsable: files,
    packages: [{ folder: '.', layer: 'unclassified' }],
    testFiles: [],
    configFiles: [],
    limitations: [],
  }),
  parse: ({ packages, parsable }) => parseSources({ commitSha, packages, files: parsable }),
  resolvers: scriptResolvers(steps),
});
const request = { repositoryPath: 'r', ref: 'main' };
const nothing = (): ResolverOutput => ({
  dependencies: [],
  unresolvedReferences: [],
  externalCallCount: 0,
  limitations: [],
});

/** What a walk by recursion does on a file that is nested too deeply. */
const overflow = (): number => 1 + overflow();

describe('the shared context', () => {
  it('is built once for all resolvers', async () => {
    const seen: ScriptContext[] = [];
    const note: ScriptStep = (context) => {
      seen.push(context);
      return nothing();
    };
    await runIndexing(stages([note, note, note]), request);

    expect(seen).toHaveLength(3);
    expect(new Set(seen).size).toBe(1);
  });

  it('leaves out a file that overflows in a later resolver, and reports it once', async () => {
    const visited: string[] = [];
    /** Counts one external call for each file, before it overflows on `deep.ts`. */
    const later: ScriptStep = (context) => {
      const output = nothing();
      for (const { path } of context.files) {
        context.attempt(path, () => {
          visited.push(path);
          output.externalCallCount += 1;
          if (path === 'deep.ts') overflow();
        });
      }
      return output;
    };
    const index = await runIndexing(stages([linkScripts, later]), request);

    // The second time without the file, by all resolvers.
    expect(visited).toEqual(['a.ts', 'b.ts', 'deep.ts', 'a.ts', 'b.ts']);
    expect(index.externalCallCount).toBe(2);
    expect(index.diagnostics).toEqual([
      {
        code: 'PARSE_ERROR',
        message: 'The file is nested too deeply to be analyzed.',
        path: 'deep.ts',
      },
    ]);
    const name = (id: string) => id.slice(commitSha.length + 3);
    expect(index.entities.map((e) => name(e.id))).toContain('deep.ts|function|deep');
    // No link of the file stays, F04's included, and the other files keep theirs.
    expect(
      index.dependencies.map((d) => `${name(d.sourceId)} ${d.type} ${name(d.targetId)}`),
    ).toEqual(['a.ts|file|a.ts IMPORTS b.ts|file|b.ts', 'a.ts|function|a CALLS b.ts|function|b']);
  });

  it('does not hide an error that is no overflow', async () => {
    const broken: ScriptStep = (context) => {
      context.attempt('a.ts', () => {
        throw new TypeError('a mistake');
      });
      return nothing();
    };

    await expect(runIndexing(stages([linkScripts, broken]), request)).rejects.toThrow('a mistake');
  });
});

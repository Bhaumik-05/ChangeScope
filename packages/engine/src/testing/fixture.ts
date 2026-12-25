import {
  type Dependency,
  type Entity,
  type RepositoryIndex,
  RepositoryIndexSchema,
} from '@cs/contracts';
import { buildGraph } from '../graph/build-graph.ts';
import type { DependencyGraph } from '../graph/graph.ts';

// A tiny hand-written pair of revisions for the store conformance suite. Base: a calls b, b calls c.
// Head: a calls b. The replacement holds only a, under the base SHA.

export const SUITE_BASE_SHA = 'c'.repeat(40);
export const SUITE_HEAD_SHA = 'd'.repeat(40);

const entity = (sha: string, name: string): Entity => {
  const key = `app|app/${name}.ts|function|${name}`;
  return {
    id: `${sha}:${key}`,
    key,
    kind: 'function',
    name,
    qualifiedName: name,
    layer: 'server',
    package: 'app',
    path: `app/${name}.ts`,
    range: { startLine: 1, startColumn: 1, endLine: 1, endColumn: 1 },
    exported: false,
    contentHash: `hash:${key}`,
  };
};

const calls = (sha: string, from: string, to: string): Dependency => ({
  sourceId: entity(sha, from).id,
  targetId: entity(sha, to).id,
  type: 'CALLS',
  status: 'resolved',
  rule: 'fixture',
  evidence: [],
});

function graph(sha: string, names: string[], dependencies: Dependency[]): DependencyGraph {
  const index: RepositoryIndex = RepositoryIndexSchema.parse({
    commitSha: sha,
    engineVersion: '0.0.0-suite',
    files: [],
    entities: names.map((name) => entity(sha, name)),
    dependencies,
    unresolvedReferences: [],
    externalCallCount: 0,
    diagnostics: [],
  });
  return buildGraph(index);
}

export const suiteBase = () =>
  graph(
    SUITE_BASE_SHA,
    ['a', 'b', 'c'],
    [calls(SUITE_BASE_SHA, 'a', 'b'), calls(SUITE_BASE_SHA, 'b', 'c')],
  );
export const suiteHead = () => graph(SUITE_HEAD_SHA, ['a', 'b'], [calls(SUITE_HEAD_SHA, 'a', 'b')]);
export const suiteReplacement = () => graph(SUITE_BASE_SHA, ['a'], []);
export const suiteId = (sha: string, name: string) => entity(sha, name).id;

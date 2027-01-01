import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Dependency, Entity, EntityKind, Layer, SourceFile } from '@cs/contracts';
import { type ExpectedResult, ExpectedResultSchema } from '@cs/fixtures-tools';
import type { StageResults } from '../../src/pipelines/stages.ts';

// Turns one revision of the hand-written expected.json into stage results (F05 spec, "Test helper
// for hand-written data"). It never reads engine output.

/** Fixed test SHAs. They are not real commits. */
export const BASE_SHA = 'a'.repeat(40);
export const HEAD_SHA = 'b'.repeat(40);

export type Revision = 'base' | 'head';

const expectedUrl = new URL('../../../../fixtures/mern-orders/expected.json', import.meta.url);

export function readExpected(): ExpectedResult {
  return ExpectedResultSchema.parse(JSON.parse(readFileSync(fileURLToPath(expectedUrl), 'utf8')));
}

function decode(part: string): string {
  return part.replace(/%(25|7C|23)/g, (_, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  );
}

/** A test assumption, not engine behaviour. */
function layerOf(path: string, pkg: string): Layer {
  if (path.split('/').includes('test')) return 'test';
  return pkg === 'client' ? 'client' : 'server';
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

function nameOf(kind: string, path: string, qualifiedName: string): string {
  if (kind === 'file' || kind === 'document') return baseName(path);
  if (kind === 'endpoint') return qualifiedName;
  const last = qualifiedName.slice(qualifiedName.lastIndexOf('.') + 1);
  return last === '' ? qualifiedName : last;
}

function entityOf(sha: string, key: string): Entity {
  const [pkg = '', path = '', kind = '', qualifiedName = ''] = key.split('|').map(decode);
  const name = nameOf(kind, path, qualifiedName);
  const entity: Entity = {
    id: `${sha}:${key}`,
    key,
    kind: kind as EntityKind,
    name,
    qualifiedName,
    layer: layerOf(path, pkg),
    package: pkg,
    path,
    range: { startLine: 1, startColumn: 1, endLine: 1, endColumn: 1 },
    exported: false,
    contentHash: `hash:${key}`,
  };
  if (kind === 'endpoint') {
    const space = qualifiedName.indexOf(' ');
    entity.details = {
      type: 'endpoint',
      httpMethod: qualifiedName.slice(0, space),
      pathTemplate: qualifiedName.slice(space + 1),
    };
  } else if (kind === 'model') {
    entity.details = { type: 'data-access', modelOrCollection: name };
  } else if (kind === 'selector') {
    entity.details = { type: 'style', selector: qualifiedName };
  }
  return entity;
}

/** One revision of `expected.json` as the outputs of the snapshot, parse and one resolver stage. */
export function stagesFromExpected(
  revision: Revision,
  expected: ExpectedResult = readExpected(),
): StageResults {
  const sha = revision === 'base' ? BASE_SHA : HEAD_SHA;
  const data = expected[revision];
  const entities = data.entities.map((key) => entityOf(sha, key));

  const files: SourceFile[] = entities
    .filter((e) => e.kind === 'file' || e.kind === 'document')
    .map((e) => ({
      path: e.path,
      package: e.package,
      fileType: e.path.slice(e.path.lastIndexOf('.') + 1),
      role: 'unclassified',
      roleEvidence: [],
      contentHash: `hash:${e.path}`,
    }));

  const dependencies: Dependency[] = data.dependencies.map((d) => ({
    sourceId: `${sha}:${d.source}`,
    targetId: `${sha}:${d.target}`,
    type: d.type,
    status: d.status,
    rule: 'fixture',
    evidence: [],
  }));

  return {
    snapshot: {
      commitSha: sha,
      files,
      parsable: files.map((f) => ({
        path: f.path,
        package: f.package,
        layer: layerOf(f.path, f.package),
        fileType: f.fileType,
        text: '',
      })),
      packages: entities
        .filter((e) => e.kind === 'package')
        .map((e) => ({ folder: e.path, layer: e.layer })),
      testFiles: [],
      configFiles: [],
      limitations: [],
    },
    parse: { entities, limitations: [], files: [] },
    resolvers: [{ dependencies, unresolvedReferences: [], externalCallCount: 0, limitations: [] }],
  };
}

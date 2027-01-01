import { type Entity, RepositoryIndexSchema } from '@cs/contracts';
import { describe, expect, it } from 'vitest';
import { detectChanges, type IndexedRevision } from '../../src/index.ts';
import { createEntity } from '../../src/parse/entity.ts';

// F06 T7: AC19. F11 makes these entities, so the indexes are written by hand.

type Written = Pick<Entity, 'kind' | 'name' | 'contentHash' | 'details'> & { exported?: boolean };

const path = 'src/orders.js';

/** An index that holds one file with the given entities. Its file is the same in every revision. */
function revisionOf(sha: string, entities: readonly Written[]): IndexedRevision {
  const common = {
    layer: 'server',
    package: '.',
    path,
    range: { startLine: 1, startColumn: 1, endLine: 1, endColumn: 9 },
    exported: false,
  } as const;
  const file: Written = { kind: 'file', name: 'orders.js', contentHash: 'file' };
  const index = {
    commitSha: sha,
    engineVersion: 'test',
    files: [
      { path, package: '.', fileType: 'js', role: 'source', roleEvidence: [], contentHash: 'file' },
    ],
    entities: [file, ...entities].map((entity) =>
      createEntity(sha, { ...common, qualifiedName: entity.name, ...entity }),
    ),
    dependencies: [],
    unresolvedReferences: [],
    externalCallCount: 0,
    diagnostics: [],
  };
  return { index: RepositoryIndexSchema.parse(index), parsed: [], texts: new Map(), testFiles: [] };
}

/** What is reported when no file is in the diff: the kind of change, the entity and its details. */
async function reported(base: readonly Written[], head: readonly Written[]) {
  const { changedEntities } = await detectChanges({
    base: revisionOf('a'.repeat(40), base),
    head: revisionOf('b'.repeat(40), head),
    diff: { files: [], limitations: [] },
  });
  return changedEntities.map(({ changeKind, key, detailKinds, baseId, headId }) => ({
    change: `${changeKind} ${key.split('|').slice(2).join(' ')}`,
    detailKinds,
    sides: [baseId && 'base', headId && 'head'].filter(Boolean).join(' '),
  }));
}

const endpoint = (pathTemplate: string, contentHash: string): Written => ({
  kind: 'endpoint',
  name: `GET ${pathTemplate}`,
  contentHash,
  details: { type: 'endpoint', httpMethod: 'GET', pathTemplate },
});
const schema = (contentHash: string, exported = false): Written => ({
  kind: 'schema',
  name: 'OrderSchema',
  contentHash,
  exported,
});
const data = (kind: 'model' | 'collection', contentHash: string): Written => ({
  kind,
  name: 'Order',
  contentHash,
  details: { type: 'data-access', modelOrCollection: 'Order' },
});

describe('routes and data access (AC19)', () => {
  it('gives `route` to an endpoint that changed under the same key', async () => {
    expect(await reported([endpoint('orders', '1')], [endpoint('orders', '2')])).toEqual([
      { change: 'modified endpoint GET orders', detailKinds: ['route'], sides: 'base head' },
    ]);
  });

  it('gives `route` to both entries of an endpoint with another path', async () => {
    expect(await reported([endpoint('orders', '1')], [endpoint('sales', '1')])).toEqual([
      { change: 'deleted endpoint GET orders', detailKinds: ['route'], sides: 'base' },
      { change: 'added endpoint GET sales', detailKinds: ['route'], sides: 'head' },
    ]);
  });

  it('gives `schema` to a schema that was modified, added or deleted', async () => {
    const entry = (changeKind: string, sides: string) => [
      { change: `${changeKind} schema OrderSchema`, detailKinds: ['schema'], sides },
    ];

    expect(await reported([schema('1')], [schema('2')])).toEqual(entry('modified', 'base head'));
    expect(await reported([], [schema('1')])).toEqual(entry('added', 'head'));
    expect(await reported([schema('1')], [])).toEqual(entry('deleted', 'base'));
  });

  it('gives `exports` alone to a schema that is only exported', async () => {
    expect(await reported([schema('1')], [schema('1', true)])).toMatchObject([
      { detailKinds: ['exports'] },
    ]);
    expect(await reported([schema('1')], [schema('2', true)])).toMatchObject([
      { detailKinds: ['exports', 'schema'] },
    ]);
  });

  it.each(['model', 'collection'] as const)('gives `data-access` to a changed %s', async (kind) => {
    expect(await reported([data(kind, '1')], [data(kind, '2')])).toEqual([
      { change: `modified ${kind} Order`, detailKinds: ['data-access'], sides: 'base head' },
    ]);
  });

  it.each(['model', 'collection'] as const)('gives an added %s no detail kind', async (kind) => {
    expect(await reported([], [data(kind, '1')])).toEqual([
      { change: `added ${kind} Order`, detailKinds: [], sides: 'head' },
    ]);
  });

  it('reports nothing when none of them changed', async () => {
    const same = [endpoint('orders', '1'), schema('1'), data('model', '1')];

    expect(await reported(same, same)).toEqual([]);
  });
});

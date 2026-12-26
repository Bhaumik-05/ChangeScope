import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SourceFileSchema } from '@cs/contracts';
import { buildFixtureRepo, type FixtureRepo } from '@cs/fixtures-tools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readSnapshot, type SnapshotResult } from '../../src/index.ts';

// F02 AC4: the table of the spec, "`mern-orders` (worked by hand)", typed in row by row.

const clientDependency = [
  'dependency:react-dom@client',
  'dependency:react@client',
  'hint:folder:client',
];

/** Path, type, package, role, layer if parsable, evidence. */
const table: [string, string, string, string, string | undefined, string[]][] = [
  ['client/index.html', 'html', 'client', 'browser-markup', 'client', clientDependency],
  [
    'client/package.json',
    'json',
    'client',
    'config',
    undefined,
    ['filename:package.json', 'hint:folder:client'],
  ],
  ['client/src/Checkout.tsx', 'tsx', 'client', 'react-client', 'client', clientDependency],
  ['client/src/api.ts', 'ts', 'client', 'react-client', 'client', clientDependency],
  ['client/src/format.js', 'js', 'client', 'react-client', 'client', clientDependency],
  [
    'client/src/main.jsx',
    'jsx',
    'client',
    'react-client',
    'client',
    ['import:react-dom', 'hint:folder:client'],
  ],
  ['client/src/styles.css', 'css', 'client', 'browser-style', 'client', clientDependency],
  [
    'client/test/Checkout.test.tsx',
    'tsx',
    'client',
    'test',
    'test',
    [
      'import:@testing-library/react',
      'import:vitest',
      'filename:*.test.*',
      'hint:folder:client',
      'hint:folder:test',
    ],
  ],
  [
    'server/package.json',
    'json',
    'server',
    'config',
    undefined,
    ['filename:package.json', 'hint:folder:server'],
  ],
  [
    'server/src/app.ts',
    'ts',
    'server',
    'express-server',
    'server',
    ['import:express', 'hint:folder:server'],
  ],
  [
    'server/src/controllers/orders.ts',
    'ts',
    'server',
    'express-server',
    'server',
    ['import:express', 'hint:folder:server'],
  ],
  [
    'server/src/models/order.ts',
    'ts',
    'server',
    'mongoose-model',
    'server',
    ['import:mongoose', 'calls:model', 'constructs:Schema', 'hint:folder:server'],
  ],
  [
    'server/src/routes/orders.ts',
    'ts',
    'server',
    'express-server',
    'server',
    ['import:express', 'hint:folder:server'],
  ],
  [
    'server/test/orders.test.ts',
    'ts',
    'server',
    'test',
    'test',
    ['import:vitest', 'filename:*.test.*', 'hint:folder:server', 'hint:folder:test'],
  ],
  ['warehouse/package.json', 'json', 'warehouse', 'config', undefined, ['filename:package.json']],
  ['warehouse/src/queue.ts', 'ts', 'warehouse', 'unclassified', 'unclassified', []],
];

describe('mern-orders (AC4)', { timeout: 60_000 }, () => {
  const source = new URL('../../../../fixtures/mern-orders/', import.meta.url);
  let fixture: FixtureRepo;

  beforeAll(() => {
    fixture = buildFixtureRepo(fileURLToPath(source));
  });

  afterAll(() => fixture.remove());

  it.each(['base', 'head'] as const)('gives the snapshot of the table for %s', async (side) => {
    const sha = side === 'base' ? fixture.baseSha : fixture.headSha;
    const snapshot: SnapshotResult = await readSnapshot(fixture.path, sha);
    // One `git rev-parse` for all rows, in their order.
    const objectIds = spawnSync(
      'git',
      ['--git-dir', fixture.path, 'rev-parse', ...table.map(([path]) => `${sha}:${path}`)],
      { encoding: 'utf8', windowsHide: true },
    ).stdout.split('\n');
    // What the fixture repository stores: the file with LF line endings.
    const stored = (path: string) =>
      readFileSync(new URL(`${side}/${path}`, source), 'utf8').replaceAll('\r\n', '\n');

    expect(snapshot.commitSha).toBe(sha);
    expect(snapshot.files).toEqual(
      table.map(([path, fileType, folder, role, , roleEvidence], row) => ({
        path,
        package: folder,
        fileType,
        role,
        roleEvidence,
        contentHash: objectIds[row],
      })),
    );
    for (const file of snapshot.files) SourceFileSchema.parse(file);

    const parsable = table.flatMap(([path, fileType, folder, , layer]) =>
      layer === undefined ? [] : [{ path, package: folder, layer, fileType, text: stored(path) }],
    );
    expect(parsable).toHaveLength(13);
    expect(snapshot.parsable).toEqual(parsable);
    expect(snapshot.packages).toEqual([
      { folder: 'client', layer: 'client' },
      { folder: 'server', layer: 'server' },
      { folder: 'warehouse', layer: 'unclassified' },
    ]);
    expect(snapshot.configFiles).toEqual(
      ['client/package.json', 'server/package.json', 'warehouse/package.json'].map((path) => ({
        path,
        text: stored(path),
      })),
    );
    expect(snapshot.limitations).toEqual([]);
  });
});

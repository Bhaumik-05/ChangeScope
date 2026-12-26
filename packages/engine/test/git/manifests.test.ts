import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readSnapshot, type SnapshotResult } from '../../src/index.ts';
import { createRepo, type TestEntry, type TestRepo } from '../helpers/git-repo.ts';

// F02 AC10 and, for names and package layers, AC6. Every expected value is worked out by hand.

const manifest = (name: unknown, dependencies: Record<string, unknown> = {}) =>
  JSON.stringify({ name, ...dependencies });

/** `0xff` is in no UTF-8 text. */
const invalidUtf8 = (before: string, after: string) =>
  Buffer.concat([Buffer.from(before), Buffer.from([0xff]), Buffer.from(after)]);

const repos: TestRepo[] = [];

async function snapshotOf(files: Record<string, TestEntry>): Promise<SnapshotResult> {
  const repo = createRepo();
  repos.push(repo);
  return readSnapshot(repo.path, repo.commit('main', files));
}

afterAll(() => {
  for (const repo of repos) repo.remove();
});

const layers = (snapshot: SnapshotResult) =>
  Object.fromEntries(snapshot.packages.map((found) => [found.folder, found.layer]));

const limitations = (snapshot: SnapshotResult) =>
  snapshot.limitations.map((found) => [found.code, found.path]);

describe('package layers (AC6)', { timeout: 60_000 }, () => {
  let snapshot: SnapshotResult;

  beforeAll(async () => {
    snapshot = await snapshotOf({
      'client/package.json': manifest('client', {
        dependencies: { react: '^19.0.0', alone: '1', shared: 'workspace:*' },
        devDependencies: { ranged: '^2.0.0', twin: '1', styled: '1', mixed: '1' },
      }),
      'server/package.json': manifest('server', {
        peerDependencies: { express: '5', shared: 'workspace:*' },
        optionalDependencies: { ranged: '~2.1.0', twin: '1', styled: '1', mixed: '1' },
      }),
      'lib/nobody/package.json': manifest('nobody'),
      'lib/alone/package.json': manifest('alone'),
      'lib/shared/package.json': manifest('shared'),
      'lib/ranged/package.json': manifest('ranged', { devDependencies: { vitest: '3' } }),
      // Its own dependency decides before its consumers do.
      'lib/styled/package.json': manifest('styled', { dependencies: { '@reduxjs/toolkit': '2' } }),
      'lib/mixed/package.json': manifest('mixed', { dependencies: { react: '19', mongodb: '6' } }),
      'lib/twin-a/package.json': manifest('twin'),
      'lib/twin-b/package.json': manifest('twin'),
      'lib/twin-c/package.json': manifest('twin'),
      'lib/unnamed/package.json': manifest(undefined),
      'lib/numbered/package.json': manifest(7),
      'lib/list/package.json': '["react"]',
      'a.js': '',
    });
  });

  it('decides each layer from the manifests, sorted by folder', () => {
    expect(snapshot.packages).toEqual([
      { folder: 'client', layer: 'client' },
      { folder: 'lib/alone', layer: 'unclassified' },
      { folder: 'lib/list', layer: 'unclassified' },
      { folder: 'lib/mixed', layer: 'unclassified' },
      { folder: 'lib/nobody', layer: 'unclassified' },
      { folder: 'lib/numbered', layer: 'unclassified' },
      { folder: 'lib/ranged', layer: 'shared' },
      { folder: 'lib/shared', layer: 'shared' },
      { folder: 'lib/styled', layer: 'client' },
      { folder: 'lib/twin-a', layer: 'unclassified' },
      { folder: 'lib/twin-b', layer: 'unclassified' },
      { folder: 'lib/twin-c', layer: 'unclassified' },
      { folder: 'lib/unnamed', layer: 'unclassified' },
      { folder: 'server', layer: 'server' },
    ]);
  });

  it('reports a repeated name once, at the second package', () => {
    expect(limitations(snapshot)).toEqual([['DUPLICATE_PACKAGE_NAME', 'lib/twin-b/package.json']]);
  });
});

describe('the other limitations (AC10)', { timeout: 60_000 }, () => {
  it('reports a tree with no file of the six types', async () => {
    const snapshot = await snapshotOf({ 'README.md': '# x', 'node_modules/a.js': '' });

    expect(limitations(snapshot)).toEqual([['NO_SUPPORTED_FILES', undefined]]);
    expect(snapshot.parsable).toEqual([]);
  });

  it('reports each unsupported type once, with its count', async () => {
    const snapshot = await snapshotOf({
      'a.js': '',
      'b.mjs': '',
      'c.MJS': '',
      'd.cjs': '',
      'e.mts': '',
      'f.cts': '',
      'g.vue': '',
      'h.svelte': '',
      'i.scss': '',
      'j.sass': '',
      'k.less': '',
      'node_modules/l.mjs': '',
      'node_modules/m.svelte': '',
    });

    const types = ['mjs', 'cjs', 'mts', 'cts', 'vue', 'svelte', 'scss', 'sass', 'less'];
    expect(snapshot.limitations).toEqual(
      types.map((type) => ({
        code: 'UNSUPPORTED_FILE_TYPE',
        message: `Files of type ${type} are not analyzed: ${type === 'mjs' ? 2 : 1}.`,
      })),
    );
    const unsupported = snapshot.files.filter((file) => /^[b-k]\./.test(file.path));
    expect(unsupported).toHaveLength(10);
    for (const file of unsupported) expect(file, file.path).not.toHaveProperty('skipReason');
  });

  it('keeps the package of a manifest that is not JSON, and the rest of the snapshot', async () => {
    const snapshot = await snapshotOf({
      'bad/package.json': '{ "name": "bad", "dependencies": { "react": "19" ',
      'bad/a.js': 'a',
      'open/package.json': '{ "dependencies": { "react": "19" } } /* never closed',
      'empty/package.json': '',
      'comma/package.json': '[,]',
      'good/package.json': manifest('good', { dependencies: { express: '5' } }),
    });

    expect(limitations(snapshot)).toEqual([
      ['CONFIG_NOT_READ', 'bad/package.json'],
      ['CONFIG_NOT_READ', 'comma/package.json'],
      ['CONFIG_NOT_READ', 'empty/package.json'],
      ['CONFIG_NOT_READ', 'open/package.json'],
    ]);
    expect(layers(snapshot)).toEqual({
      bad: 'unclassified',
      comma: 'unclassified',
      empty: 'unclassified',
      good: 'server',
      open: 'unclassified',
    });
    expect(snapshot.parsable).toMatchObject([{ path: 'bad/a.js', package: 'bad', text: 'a' }]);
  });

  it('reads a manifest with a byte order mark, comments and trailing commas', async () => {
    const snapshot = await snapshotOf({
      'bom/package.json': `\uFEFF${manifest('bom', { dependencies: { react: '19' } })}`,
      'loose/package.json': [
        '// a "quoted" comment',
        '{ /* , } */',
        '  "homepage": "http://x.invalid/*not a comment*/",',
        '  "description": "a \\" quote, ]",',
        '  "dependencies": { "express": "5", },',
        '}',
      ].join('\r\n'),
      'a.js': '',
    });

    expect(snapshot.limitations).toEqual([]);
    expect(layers(snapshot)).toEqual({ bom: 'client', loose: 'server' });
  });

  it('reports text that is not UTF-8 and still uses it', async () => {
    const snapshot = await snapshotOf({
      'a.js': invalidUtf8("const a = '", "';"),
      // A real replacement character is valid UTF-8.
      'b.js': '�',
      'package.json': invalidUtf8('{ "description": "', '", "dependencies": { "react": "1" } }'),
    });

    expect(limitations(snapshot)).toEqual([
      ['INVALID_UTF8', 'a.js'],
      ['INVALID_UTF8', 'package.json'],
    ]);
    expect(snapshot.parsable[0]).toMatchObject({ path: 'a.js', text: "const a = '�';" });
    expect(layers(snapshot)).toEqual({ '.': 'client' });
  });

  it('gives a nested manifest its own package, and no manifest the package "."', async () => {
    const snapshot = await snapshotOf({
      'app/package.json': '{}',
      'app/src/a.js': '',
      'app/sub/package.json': '{}',
      'app/sub/b.js': '',
      'c.js': '',
    });

    expect(snapshot.parsable.map((file) => [file.path, file.package])).toEqual([
      ['app/src/a.js', 'app'],
      ['app/sub/b.js', 'app/sub'],
      ['c.js', '.'],
    ]);
    expect(snapshot.packages.map((found) => found.folder)).toEqual(['app', 'app/sub']);
  });
});

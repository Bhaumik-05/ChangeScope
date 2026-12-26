import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ChangeScopeError, SourceFileSchema } from '@cs/contracts';
import { buildFixtureRepo, type FixtureRepo } from '@cs/fixtures-tools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseSources, readSnapshot, type SnapshotResult } from '../../src/index.ts';
import { createRepo, type TestRepo } from '../helpers/git-repo.ts';

// F02 AC11 and the `parseSources` half of AC18.

// Typed by hand from the fixture, in code-unit path order. The text is the package of each file.
const mernFiles = [
  ['client/index.html', 'client'],
  ['client/package.json', 'client'],
  ['client/src/Checkout.tsx', 'client'],
  ['client/src/api.ts', 'client'],
  ['client/src/format.js', 'client'],
  ['client/src/main.jsx', 'client'],
  ['client/src/styles.css', 'client'],
  ['client/test/Checkout.test.tsx', 'client'],
  ['server/package.json', 'server'],
  ['server/src/app.ts', 'server'],
  ['server/src/controllers/orders.ts', 'server'],
  ['server/src/models/order.ts', 'server'],
  ['server/src/routes/orders.ts', 'server'],
  ['server/test/orders.test.ts', 'server'],
  ['warehouse/package.json', 'warehouse'],
  ['warehouse/src/queue.ts', 'warehouse'],
] as const;
const mernSources = mernFiles.map(([path]) => path).filter((path) => !path.endsWith('.json'));

describe('mern-orders (AC18)', { timeout: 60_000 }, () => {
  let fixture: FixtureRepo;
  let snapshot: SnapshotResult;

  beforeAll(async () => {
    fixture = buildFixtureRepo(
      fileURLToPath(new URL('../../../../fixtures/mern-orders', import.meta.url)),
    );
    snapshot = await readSnapshot(fixture.path, fixture.headSha);
  });

  afterAll(() => fixture.remove());

  it('lists every tracked file with its package and its Git object ID', () => {
    const objectId = (path: string) =>
      spawnSync('git', ['--git-dir', fixture.path, 'rev-parse', `${fixture.headSha}:${path}`], {
        encoding: 'utf8',
        windowsHide: true,
      }).stdout.trim();

    expect(snapshot.commitSha).toBe(fixture.headSha);
    expect(snapshot.files.map((file) => [file.path, file.package])).toEqual(mernFiles);
    for (const file of snapshot.files) {
      expect(SourceFileSchema.parse(file).contentHash, file.path).toBe(objectId(file.path));
    }
    expect(snapshot.packages.map((found) => found.folder)).toEqual([
      'client',
      'server',
      'warehouse',
    ]);
  });

  it('gives parseSources the 13 source files as they are', async () => {
    expect(snapshot.parsable.map((file) => file.path)).toEqual(mernSources);
    for (const file of snapshot.parsable) {
      expect(['js', 'jsx', 'ts', 'tsx', 'html', 'css']).toContain(file.fileType);
    }

    const parsed = await parseSources({
      commitSha: snapshot.commitSha,
      packages: snapshot.packages,
      files: snapshot.parsable,
    });

    const fileEntities = parsed.entities
      .filter((entity) => entity.kind === 'file' || entity.kind === 'document')
      .map((entity) => entity.path);
    expect(fileEntities.sort()).toEqual([...mernSources].sort());
  });
});

describe('a tree of unusual names', { timeout: 60_000 }, () => {
  let repo: TestRepo;
  let snapshot: SnapshotResult;

  beforeAll(async () => {
    repo = createRepo();
    const sha = repo.commit('main', {
      'a/x.ts': '',
      'a.b/x.ts': '',
      '.gitignore': 'x\n',
      Dockerfile: 'FROM node\n',
      'UPPER.JS': '',
      'sp ace/é.js': '',
      'sub/package.json': '{}\n',
      'sub/deep/types.d.ts': '',
    });
    snapshot = await readSnapshot(repo.path, sha);
  });

  afterAll(() => repo.remove());

  it('sorts whole paths by code unit and keeps them as Git stores them', () => {
    expect(snapshot.files.map((file) => [file.path, file.fileType, file.package])).toEqual([
      ['.gitignore', 'none', '.'],
      ['Dockerfile', 'none', '.'],
      ['UPPER.JS', 'js', '.'],
      ['a.b/x.ts', 'ts', '.'],
      ['a/x.ts', 'ts', '.'],
      ['sp ace/é.js', 'js', '.'],
      ['sub/deep/types.d.ts', 'ts', 'sub'],
      ['sub/package.json', 'json', 'sub'],
    ]);
    expect(snapshot.parsable.map((file) => file.path)).toEqual([
      'UPPER.JS',
      'a.b/x.ts',
      'a/x.ts',
      'sp ace/é.js',
      'sub/deep/types.d.ts',
    ]);
    // No manifest at the root, so `.` is the package of files but not a package of the list.
    expect(snapshot.packages.map((found) => found.folder)).toEqual(['sub']);
  });

  it('rejects what is not a commit', async () => {
    const blob = repo.git('rev-parse', 'main:Dockerfile');

    await expect(readSnapshot(repo.path, blob)).rejects.toThrow(ChangeScopeError);
    await expect(readSnapshot(repo.path, blob)).rejects.toMatchObject({
      code: 'INVALID_REVISION',
    });
  });
});

describe('the text of a file (AC11)', { timeout: 60_000 }, () => {
  let repo: TestRepo;

  beforeAll(() => {
    repo = createRepo();
  });

  afterAll(() => repo.remove());

  it('is the stored bytes, whatever the repository says about line endings and filters', async () => {
    const stored = '\uFEFFconst a = "é";\r\nconst b = a;\r\n';
    const lf = 'const c = 1;\n';
    const sha = repo.commit('main', {
      '.gitattributes': '*.js filter=upper text eol=crlf\n',
      'crlf.js': stored,
      'lf.js': lf,
    });
    repo.git('config', 'core.autocrlf', 'true');
    repo.git('config', 'filter.upper.smudge', 'tr a-z A-Z');

    const snapshot = await readSnapshot(repo.path, sha);

    expect(snapshot.parsable.map((file) => file.text)).toEqual([stored, lf]);
  });

  it('is the text of its own object, whatever a replace ref says', async () => {
    const sha = repo.commit('replaced', { 'own.js': 'own\n' });
    const other = repo.commit('other', { 'other.js': 'other\n' });
    const id = (commit: string, path: string) => repo.git('rev-parse', `${commit}:${path}`);
    repo.git('replace', id(sha, 'own.js'), id(other, 'other.js'));
    // Without this, the test could pass with a replace ref that does nothing.
    expect(repo.git('cat-file', 'blob', id(sha, 'own.js'))).toBe('other');

    const snapshot = await readSnapshot(repo.path, sha);

    expect(snapshot.parsable.find((file) => file.path === 'own.js')?.text).toBe('own\n');
  });
});

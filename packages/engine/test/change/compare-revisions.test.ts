import { fileURLToPath } from 'node:url';
import { ChangedEntitySchema } from '@cs/contracts';
import { buildFixtureRepo } from '@cs/fixtures-tools';
import { describe, expect, it } from 'vitest';
import { compareRevisions } from '../../src/index.ts';
import { createRepo } from '../helpers/git-repo.ts';
import { compareFiles, lines } from './helpers.ts';

// F06 T1: AC1, AC4 and the second half of AC21. Lines, columns and keys are counted by hand.

/** A range that starts in the first column. */
const range = (startLine: number, endLine: number, endColumn: number) => ({
  startLine,
  startColumn: 1,
  endLine,
  endColumn,
});

describe('added, modified and deleted entities (AC1)', { timeout: 60_000 }, () => {
  it('reports exactly the three functions that changed, and not their file', async () => {
    const { revisions, changes } = await compareFiles(
      {
        'src/a.js': lines(
          'function kept() {',
          '  return 1;',
          '}',
          'function edited(a) {',
          '  return a;',
          '}',
          'function gone() {',
          '  return 3;',
          '}',
        ),
      },
      {
        'src/a.js': lines(
          'function added() {',
          '  return 4;',
          '}',
          'function kept() {',
          '  return 1;',
          '}',
          'function edited(a) {',
          '  if (a) return 2;',
          '  return a;',
          '}',
        ),
      },
    );
    const base = revisions.effectiveBaseSha;
    const head = revisions.headSha;

    expect(changes.changedEntities).toMatchObject([
      { key: '.|src/a.js|function|added', changeKind: 'added' },
      { key: '.|src/a.js|function|edited', changeKind: 'modified' },
      { key: '.|src/a.js|function|gone', changeKind: 'deleted' },
    ]);
    const [added, edited, gone] = changes.changedEntities;
    expect(added).toMatchObject({
      headId: `${head}:.|src/a.js|function|added`,
      headRange: range(1, 3, 2),
    });
    expect(added).not.toHaveProperty('baseId');
    expect(added).not.toHaveProperty('baseRange');
    expect(edited).toMatchObject({
      baseId: `${base}:.|src/a.js|function|edited`,
      headId: `${head}:.|src/a.js|function|edited`,
      baseRange: range(4, 6, 2),
      headRange: range(7, 10, 2),
    });
    expect(gone).toMatchObject({
      baseId: `${base}:.|src/a.js|function|gone`,
      baseRange: range(7, 9, 2),
    });
    expect(gone).not.toHaveProperty('headId');
    expect(gone).not.toHaveProperty('headRange');
    expect(changes.limitations).toEqual([]);
    for (const entry of changes.changedEntities) {
      expect(ChangedEntitySchema.safeParse(entry).success).toBe(true);
    }
  });

  it('reports an added and a deleted file with every entity in it', async () => {
    const { changes } = await compareFiles(
      {
        'src/kept.js': 'function kept() {}\n',
        'src/old.js': 'const limit = 5;\nfunction first() {}\n',
      },
      {
        'src/old.js': null,
        'src/new.css': '.banner { color: red; }\n',
        'src/new.ts': 'interface Order { id: string }\nclass Cart { total() { return 0; } }\n',
      },
    );

    expect(changes.changedEntities.map((e) => `${e.changeKind} ${e.key}`)).toEqual([
      'added .|src/new.css|file|new.css',
      'added .|src/new.css|selector|.banner',
      'added .|src/new.ts|class|Cart',
      'added .|src/new.ts|file|new.ts',
      'added .|src/new.ts|interface|Order',
      'added .|src/new.ts|method|Cart.total',
      'deleted .|src/old.js|file|old.js',
      'deleted .|src/old.js|function|first',
      'deleted .|src/old.js|variable|limit',
    ]);
    expect(changes.limitations).toEqual([]);
    for (const entry of changes.changedEntities) {
      expect(ChangedEntitySchema.safeParse(entry).success).toBe(true);
    }
  });

  it('reports a function whose `export` alone was added', async () => {
    const { changes } = await compareFiles(
      { 'src/a.js': 'function a() {}\nfunction b() {}\n' },
      { 'src/a.js': 'export function a() {}\nfunction b() {}\n' },
    );

    expect(changes.changedEntities).toMatchObject([
      { key: '.|src/a.js|function|a', changeKind: 'modified' },
    ]);
  });
});

describe('a function deleted together with its caller (AC4)', { timeout: 60_000 }, () => {
  it('reports both as deleted, with only a base side', async () => {
    const { revisions, changes } = await compareFiles(
      {
        'src/a.js': lines(
          'function helper() {}',
          'function caller() { helper(); }',
          'function other() {}',
        ),
      },
      { 'src/a.js': 'function other() {}\n' },
    );

    expect(changes.changedEntities).toMatchObject([
      { changeKind: 'deleted', baseId: `${revisions.effectiveBaseSha}:.|src/a.js|function|caller` },
      { changeKind: 'deleted', baseId: `${revisions.effectiveBaseSha}:.|src/a.js|function|helper` },
    ]);
    for (const entry of changes.changedEntities) expect(entry).not.toHaveProperty('headId');
  });
});

describe('compareRevisions', { timeout: 60_000 }, () => {
  it('gives empty lists when base equals head (AC21)', async () => {
    const repo = createRepo();
    try {
      repo.commit('main', { 'src/a.js': 'function a() {}\nfunction a() {}\n' });
      const { changes } = await compareRevisions(repo.path, 'main', 'main');

      expect(changes).toEqual({ changedEntities: [], limitations: [] });
    } finally {
      repo.remove();
    }
  });

  it('compares with the merge base, and keeps both indexed revisions and the diff', async () => {
    const repo = createRepo();
    try {
      const fork = repo.commit('main', { 'a.js': 'function a() {}\n' });
      const requested = repo.commit('main', { 'only-main.js': 'function m() {}\n' });
      const head = repo.commit('topic', { 'b.js': 'function b() {}\n' }, fork);
      const result = await compareRevisions(repo.path, 'main', 'topic');

      expect(result.revisions).toEqual({
        requestedBaseSha: requested,
        effectiveBaseSha: fork,
        headSha: head,
      });
      expect(result.changes.changedEntities.map((e) => `${e.changeKind} ${e.key}`)).toEqual([
        'added .|b.js|file|b.js',
        'added .|b.js|function|b',
      ]);
      expect(result.base.index.commitSha).toBe(fork);
      expect(result.head.index.commitSha).toBe(head);
      expect(result.head.parsed.map((f) => f.path)).toEqual(['a.js', 'b.js']);
      expect(result.head.texts.get('b.js')).toBe('function b() {}\n');
      expect(result.diff.files.map((f) => f.path)).toEqual(['b.js']);
    } finally {
      repo.remove();
    }
  });

  it('finds the one entity of mern-orders that changed', async () => {
    const fixture = fileURLToPath(new URL('../../../../fixtures/mern-orders/', import.meta.url));
    const repo = buildFixtureRepo(fixture);
    try {
      const { changes } = await compareRevisions(repo.path, repo.baseSha, repo.headSha);

      expect(changes.changedEntities).toMatchObject([
        {
          key: 'server|server/src/models/order.ts|variable|OrderSchema',
          changeKind: 'modified',
          baseRange: { startLine: 3, endLine: 11 },
          headRange: { startLine: 3, endLine: 12 },
        },
      ]);
      expect(changes.limitations).toEqual([]);
    } finally {
      repo.remove();
    }
  });
});

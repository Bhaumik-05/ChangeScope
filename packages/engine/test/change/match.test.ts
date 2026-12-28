import type { ChangedEntity } from '@cs/contracts';
import { describe, expect, it } from 'vitest';
import { matchEntities } from '../../src/change/match.ts';
import type { Comparison } from '../../src/index.ts';
import { createEntity } from '../../src/parse/entity.ts';
import { compareFiles, lines } from './helpers.ts';

// F06 T2: AC7, AC8, AC18 and the IDs of AC2. Keys, pairs and complexities are worked out by hand.

/** What was reported, with each ID as `base:` or `head:` and its key. */
function reported({ revisions, changes }: Comparison) {
  const side = (id: string | undefined, sha: string, name: string) =>
    id === undefined ? [] : [id.replace(`${sha}:`, `${name}:`)];
  return changes.changedEntities.map((e) =>
    [
      e.changeKind,
      e.key,
      ...side(e.baseId, revisions.effectiveBaseSha, 'base'),
      ...side(e.headId, revisions.headSha, 'head'),
    ].join(' '),
  );
}

/** The kind of change and the key alone. */
const summary = ({ changes }: Comparison) =>
  changes.changedEntities.map((e) => `${e.changeKind} ${e.key}`);

describe('renamed files (AC2)', { timeout: 60_000 }, () => {
  const kept = [
    'function kept(a) {',
    '  return a + 1;',
    '}',
    'function other() {',
    '  return 2;',
    '}',
  ];

  it('matches the entities across the rename and reports the file once', async () => {
    const result = await compareFiles(
      { 'src/old.js': lines(...kept, 'function edited() {', '  return 3;', '}') },
      {
        'src/old.js': null,
        'lib/new.js': lines(...kept, 'function edited() {', '  return 4;', '}'),
      },
    );

    expect(result.diff.files).toMatchObject([{ status: 'renamed', oldPath: 'src/old.js' }]);
    expect(reported(result)).toEqual([
      'modified .|lib/new.js|file|new.js base:.|src/old.js|file|old.js head:.|lib/new.js|file|new.js',
      'modified .|lib/new.js|function|edited base:.|src/old.js|function|edited head:.|lib/new.js|function|edited',
    ]);
  });

  it('reports a renamed file and document that were not edited', async () => {
    const page = '<!doctype html>\n<title>Orders</title>\n<p>All orders</p>\n';
    const result = await compareFiles(
      { 'a.js': lines(...kept), 'page.html': page },
      { 'a.js': null, 'b.js': lines(...kept), 'page.html': null, 'home.html': page },
    );

    expect(reported(result)).toEqual([
      'modified .|b.js|file|b.js base:.|a.js|file|a.js head:.|b.js|file|b.js',
      'modified .|home.html|document|home.html base:.|page.html|document|page.html head:.|home.html|document|home.html',
    ]);
  });

  it('does not match a new file at the old path of a renamed one', () => {
    const file = (sha: string, path: string, kind: 'file' | 'document') =>
      createEntity(sha, {
        kind,
        name: path,
        qualifiedName: path,
        layer: 'unclassified',
        package: '.',
        path,
        range: { startLine: 1, startColumn: 1, endLine: 1, endColumn: 1 },
        exported: false,
        contentHash: 'same',
      });
    const old = file('a'.repeat(40), 'old', 'document');
    // A file and a document match too: the path alone decides.
    const renamed = file('b'.repeat(40), 'new', 'file');
    const another = file('b'.repeat(40), 'old', 'document');

    expect(matchEntities([old], [another, renamed], new Map([['old', 'new']]))).toEqual([
      { head: another },
      { base: old, head: renamed },
    ]);
  });
});

describe('entities that share a name (AC7)', { timeout: 60_000 }, () => {
  const key = '.|a.js|function|f';

  it('reports only the first of two when it is deleted', async () => {
    const result = await compareFiles(
      { 'a.js': 'function f() { return 1; }\nfunction f() { return 2; }\n' },
      { 'a.js': 'function f() { return 2; }\n' },
    );

    expect(reported(result)).toEqual([`deleted ${key} base:${key}`]);
  });

  it('pairs by equal hash first and the rest in source order', async () => {
    const result = await compareFiles(
      {
        'a.js': lines(
          'function f() { return 1; }',
          'function f() { return 2; }',
          'function f() { return 3; }',
        ),
      },
      { 'a.js': lines('function f() { return 2; }', 'function f() { return 4; }') },
    );

    expect(reported(result)).toEqual([
      `modified ${key}#2 base:${key} head:${key}#2`,
      `deleted ${key}#3 base:${key}#3`,
    ]);
  });

  it('takes the tenth after the second', async () => {
    const functions = (count: number, start: number) =>
      lines(...Array.from({ length: count }, (_, i) => `function f() { return ${start + i}; }`));
    const result = await compareFiles(
      { 'a.js': functions(11, 100) },
      { 'a.js': functions(10, 200) },
    );

    const deleted = result.changes.changedEntities.filter((e) => e.changeKind === 'deleted');
    expect(deleted.map((e) => e.key)).toEqual([`${key}#11`]);
    expect(result.changes.changedEntities).toHaveLength(11);
  });
});

describe('what is and is not the same entity (AC8)', { timeout: 60_000 }, () => {
  it('reports only the package when a package.json is added above unchanged files', async () => {
    const result = await compareFiles(
      { 'server/a.js': 'export function a() {}\n', 'server/a.css': '.a { color: red; }\n' },
      { 'server/package.json': '{ "name": "server" }\n' },
    );

    expect(summary(result)).toEqual(['added server|server|package|server']);
  });

  it('reports a moved package folder as deleted and added', async () => {
    const text = 'function a() {\n  return 1;\n}\n';
    const result = await compareFiles(
      { 'one/package.json': '{ "name": "one" }\n', 'one/a.js': text },
      {
        'one/package.json': null,
        'one/a.js': null,
        'two/package.json': '{ "name": "one" }\n',
        'two/a.js': text,
      },
    );

    expect(summary(result)).toEqual([
      'deleted one|one|package|one',
      'modified two|two/a.js|file|a.js',
      'added two|two|package|two',
    ]);
  });

  it('reports nothing when a function moved within its file', async () => {
    const result = await compareFiles(
      { 'a.js': 'function a() { return 1; }\nfunction b() { return 2; }\n' },
      { 'a.js': 'function b() { return 2; }\n\nfunction a() { return 1; }\n' },
    );

    expect(summary(result)).toEqual([]);
  });

  it('reports a function moved to another file as deleted and added', async () => {
    const result = await compareFiles(
      {
        'a.js': 'function a() { return 1; }\nfunction moved() { return 2; }\n',
        'b.js': 'function b() { return 3; }\n',
      },
      {
        'a.js': 'function a() { return 1; }\n',
        'b.js': 'function b() { return 3; }\nfunction moved() { return 2; }\n',
      },
    );

    expect(summary(result)).toEqual([
      'deleted .|a.js|function|moved',
      'added .|b.js|function|moved',
    ]);
  });

  it('reports a function that became a component as deleted and added', async () => {
    const result = await compareFiles(
      { 'a.jsx': 'function Box() { return 1; }\n' },
      { 'a.jsx': 'function Box() { return <p />; }\n' },
    );

    expect(summary(result)).toEqual([
      'added .|a.jsx|component|Box',
      'deleted .|a.jsx|function|Box',
    ]);
  });
});

describe('complexityChange (AC18)', { timeout: 60_000 }, () => {
  const byName = ({ changes }: Comparison) =>
    new Map<string, ChangedEntity>(
      changes.changedEntities.map((e) => [e.key.slice(e.key.lastIndexOf('|') + 1), e]),
    );

  it('is head minus base, with a missing side as 0', async () => {
    const changes = byName(
      await compareFiles(
        {
          'a.js': lines(
            // 1 + if + || = 3
            'function gone(a, b) { if (a || b) return 1; return 2; }',
            // 1 + if = 2
            'function grown(a) { if (a) return 1; return 2; }',
            // 1 + if + if = 3
            'function level(a, b) { if (a) return 1; if (b) return 2; return 3; }',
          ),
        },
        {
          'a.js': lines(
            // 1 + if + && + if = 4
            'function added(a, b) { if (a && b) return 1; if (b) return 2; return 3; }',
            // 1 + if + for + while + ternary = 5
            'function grown(a) { if (a) return 1; for (;;) { while (a) {} } return a ? 2 : 3; }',
            // 1 + if + ?? = 3
            'function level(a, b) { if (a) return 1; return b ?? 3; }',
          ),
        },
      ),
    );

    expect([...changes].map(([name, e]) => [name, e.changeKind, e.complexityChange])).toEqual([
      ['added', 'added', 4],
      ['gone', 'deleted', -3],
      ['grown', 'modified', 3],
      ['level', 'modified', 0],
    ]);
  });

  it('is absent without a complexity on both sides', async () => {
    const changes = byName(
      await compareFiles(
        {
          'a.js': 'const limit = 1;\nclass Cart {}\n',
          'a.css': '.a { color: red; }\n',
          'b.jsx': 'function Box() { return <p />; }\n',
        },
        {
          'a.js': 'const limit = 2;\nclass Cart extends Map {}\n',
          'a.css': '.a { color: blue; }\n',
          'b.jsx': 'class Box extends React.Component { render() { return <p />; } }\n',
        },
      ),
    );

    for (const name of ['limit', 'Cart', '.a', 'Box']) {
      expect(changes.get(name), name).toMatchObject({ changeKind: 'modified' });
      expect(changes.get(name), name).not.toHaveProperty('complexityChange');
    }
  });
});

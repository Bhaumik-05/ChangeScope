import { describe, expect, it } from 'vitest';
import {
  type ChangedFile,
  type ChangeResult,
  detectChanges,
  type IndexedRevision,
  parseSources,
} from '../../src/index.ts';
import { runStages } from '../../src/pipelines/run-indexing.ts';
import { compareFiles, lines } from './helpers.ts';

// F06 T7: AC5 and AC14. Every expected list is worked out by hand from the "Detail kinds" table and
// "Order of CSS rules" of the spec.

/** Every reported entity: the kind of change, the key without its package, and the detail kinds. */
const written = ({ changedEntities }: ChangeResult) =>
  changedEntities.map((e) =>
    `${e.changeKind} ${e.key.slice(e.key.indexOf('|') + 1)}: ${e.detailKinds.join(' ')}`.trimEnd(),
  );

/** One revision that holds a single stylesheet, parsed without Git. */
function revisionOf(path: string, text: string, sha: string): Promise<IndexedRevision> {
  const file = { path, package: '.', fileType: 'css' };
  return runStages(
    {
      snapshot: () => ({
        commitSha: sha,
        files: [{ ...file, role: 'source', roleEvidence: [], contentHash: `${sha}-text` }],
        parsable: [{ ...file, layer: 'unclassified', text }],
        packages: [],
        testFiles: [],
        configFiles: [],
        limitations: [],
      }),
      parse: ({ commitSha, packages, parsable }) =>
        parseSources({ commitSha, packages, files: parsable }),
      resolvers: [],
    },
    { repositoryPath: '.', ref: sha },
  );
}

/** What F06 reports for a stylesheet with these rules in base and in head. */
async function reported(base: string[], head: string[], headPath = 'a.css'): Promise<string[]> {
  const renamed: ChangedFile = {
    status: 'renamed',
    path: headPath,
    oldPath: 'a.css',
    fileType: 'css',
    binary: false,
    linesAdded: 0,
    linesDeleted: 0,
    hunks: [],
  };
  return written(
    await detectChanges({
      base: await revisionOf('a.css', lines(...base), 'a'.repeat(40)),
      head: await revisionOf(headPath, lines(...head), 'b'.repeat(40)),
      diff: { files: headPath === 'a.css' ? [] : [renamed], limitations: [] },
    }),
  );
}

const a = '.a { color: red; }';
const b = '.b { color: blue; }';
const p = 'p { margin: 0; }';

describe('style (AC5)', { timeout: 60_000 }, () => {
  it('reports only the selector whose declaration changed, and only in its package', async () => {
    const banner = '.banner { color: red; }\n.total { color: red; }\n';
    const { changes } = await compareFiles(
      {
        'client/package.json': '{ "name": "client" }\n',
        'client/app.css': banner,
        'admin/package.json': '{ "name": "admin" }\n',
        'admin/app.css': banner,
      },
      { 'client/app.css': '.banner { color: blue; }\n.total { color: red; }\n' },
    );

    expect(changes.changedEntities.map(({ key }) => key)).toEqual([
      'client|client/app.css|selector|.banner',
    ]);
    expect(written(changes)).toEqual(['modified client/app.css|selector|.banner: style']);
  });

  it('is given to a style rule', async () => {
    expect(await reported([p], ['p { margin: 1px; }'])).toEqual([
      'modified a.css|style-rule|p: style',
    ]);
  });

  it('is given when the selector text of a rule changes', async () => {
    expect(await reported([a], ['.a:hover { color: red; }'])).toEqual([
      'modified a.css|selector|.a: style',
    ]);
  });

  it('is given when a surrounding condition changes', async () => {
    expect(
      await reported([`@media (min-width: 1px) { ${a} }`], [`@media (min-width: 2px) { ${a} }`]),
    ).toEqual(['modified a.css|selector|.a: style']);
  });

  it('is given when one of several rules of a selector is deleted', async () => {
    expect(await reported([a, '.a { margin: 0; }'], [a])).toEqual([
      'modified a.css|selector|.a: style',
    ]);
  });

  it('is not given to an added or deleted selector', async () => {
    expect(await reported([a], [b])).toEqual([
      'deleted a.css|selector|.a:',
      'added a.css|selector|.b:',
    ]);
  });
});

describe('rule-order (AC14)', { timeout: 60_000 }, () => {
  const order = ['modified a.css|file|a.css: rule-order'];

  it('is given to the stylesheet alone when two rules swap places', async () => {
    expect(await reported([a, b], [b, a])).toEqual(order);
  });

  it('is given when a style rule swaps with a selector', async () => {
    expect(await reported([p, a], [a, p])).toEqual(order);
  });

  it('is given when two style rules with the same selector swap places', async () => {
    const other = 'p { margin: 1px; }';

    expect(await reported([p, other], [other, p])).toEqual(order);
  });

  it('is given beside `renamed`, and not for a rename alone', async () => {
    expect(await reported([a, b], [b, a], 'b.css')).toEqual([
      'modified b.css|file|b.css: renamed rule-order',
    ]);
    expect(await reported([a, b], [a, b], 'b.css')).toEqual(['modified b.css|file|b.css: renamed']);
  });

  it('is given beside `imports` when both changed', async () => {
    expect(await reported([a, b], ['@import "c.css";', b, a])).toEqual([
      'modified a.css|file|a.css: imports rule-order',
    ]);
  });

  it('is not given when rules only move further down', async () => {
    expect(await reported([a, b], ['', '', a, '', b])).toEqual([]);
  });

  it('is not given for names that share a rule', async () => {
    const both = '.a.b { color: red; }';

    expect(await reported([both], ['', both])).toEqual([]);
  });

  it.each([
    ['before', ['.c { top: 0; }', a, b]],
    ['between', [a, '.c { top: 0; }', b]],
    ['after', [a, b, '.c { top: 0; }']],
  ])('is not given when a rule is added or deleted %s others', async (_, withRule) => {
    expect(await reported([a, b], withRule)).toEqual(['added a.css|selector|.c:']);
    expect(await reported(withRule, [a, b])).toEqual(['deleted a.css|selector|.c:']);
  });

  it('is not given when the first of two rules of a selector is added or deleted', async () => {
    const later = '.a { margin: 0; }';
    const change = ['modified a.css|selector|.a: style'];

    expect(await reported([a, b, later], [b, later])).toEqual(change);
    expect(await reported([b, later], [a, b, later])).toEqual(change);
  });

  it('is not given when the first of two equal style rules is added or deleted', async () => {
    // Equal hashes pair the first `p` with the one that is left, on the other side of `.a`.
    expect(await reported([p, a, p], [a, p])).toEqual(['deleted a.css|style-rule|p#2:']);
    expect(await reported([a, p], [p, a, p])).toEqual(['added a.css|style-rule|p#2:']);
  });

  it('is given for other rules when one of two equal style rules is deleted', async () => {
    expect(await reported([p, a, b, p], [b, a, p])).toEqual([
      'modified a.css|file|a.css: rule-order',
      'deleted a.css|style-rule|p#2:',
    ]);
  });

  it('is not given when a rule is edited in another place', async () => {
    expect(await reported([a, b], [b, '.a { color: green; }'])).toEqual([
      'modified a.css|selector|.a: style',
    ]);
  });
});

import { type ChangedEntity, ChangedEntitySchema } from '@cs/contracts';
import { describe, expect, it } from 'vitest';
import { readSnapshot } from '../../src/git/snapshot.ts';
import {
  type ChangeResult,
  type Comparison,
  detectChanges,
  type IndexedRevision,
  parseSources,
  readDiff,
} from '../../src/index.ts';
import { runStages } from '../../src/pipelines/run-indexing.ts';
import { createRepo } from '../helpers/git-repo.ts';
import { compareFiles, lines } from './helpers.ts';

// F06 T8: AC15, AC16, AC17 and AC24. The entries, counts and causes are worked out by hand from
// "Files that were not read fully" of the spec.

/** An entry as `modified a.js|file|a.js: renamed [syntax-error] base head`. */
const entry = (e: ChangedEntity) =>
  [
    `${e.changeKind} ${e.key.slice(e.key.indexOf('|') + 1)}:`,
    ...e.detailKinds,
    ...(e.fallbackReason ? [`[${e.fallbackReason}]`] : []),
    ...(e.baseId ? ['base'] : []),
    ...(e.headId ? ['head'] : []),
  ].join(' ');

/** Every entry, after checking it against the contract. A side has a range exactly when it has an ID. */
function written({ changedEntities }: ChangeResult): string[] {
  for (const e of changedEntities) {
    ChangedEntitySchema.parse(e);
    expect([e.baseRange !== undefined, e.headRange !== undefined]).toEqual([
      e.baseId !== undefined,
      e.headId !== undefined,
    ]);
  }
  return changedEntities.map(entry);
}

const reported = ({ changes }: Comparison) => written(changes);

/** The limitation of a file, with its cause and the number of entities on one side only. */
const limitation = (path: string, cause: string, oneSided: number) => ({
  code: 'CHANGE_NOT_FULLY_ANALYZED',
  message:
    `${cause} Entities found on one side only: ${oneSided}. Added or deleted entities and ` +
    'changed exports may be missing, and the complexity total is incomplete.',
  path,
});

const brokenIn = (side: string) => `In ${side}, the file has a syntax error.`;
const skippedIn = (side: string, reason: string) => `In ${side}, the file was skipped (${reason}).`;
const unreadType = (side: string) => `In ${side}, the file is of a type that is not analyzed.`;

const one = lines('function one() {', '  return 1;', '}');
const two = lines('function two() {', '  return 2;', '}');
const editedOne = lines('function one() {', '  return 10;', '}');
const brokenTwo = lines('function two() {', '  return 2 + ;', '}');
const three = lines('function three() {', '  return 3;', '}');
const brokenThree = lines('function three() {', '  return 3 + ;', '}');
/** Longer than the 1 MiB that is read. */
const padding = `// ${'x'.repeat(1_048_576)}\n`;

describe('a syntax error in a changed file (AC15)', { timeout: 60_000 }, () => {
  it('in head only does not delete the function that holds it', async () => {
    const result = await compareFiles(
      { 'a.js': one + two + three },
      { 'a.js': editedOne + brokenTwo + three },
    );

    expect(reported(result)).toEqual([
      'modified a.js|file|a.js: [syntax-error] base head',
      'modified a.js|function|one: body base head',
    ]);
    expect(result.changes.limitations).toEqual([limitation('a.js', brokenIn('head'), 1)]);
  });

  it('in base only does not add the function that held it', async () => {
    const result = await compareFiles(
      { 'a.js': one + brokenTwo + three },
      { 'a.js': editedOne + two + three },
    );

    expect(reported(result)).toEqual([
      'modified a.js|file|a.js: [syntax-error] base head',
      'modified a.js|function|one: body base head',
    ]);
    expect(result.changes.limitations).toEqual([limitation('a.js', brokenIn('base'), 1)]);
  });

  it('in both revisions neither adds nor deletes', async () => {
    const result = await compareFiles(
      { 'a.js': one + brokenTwo + three },
      { 'a.js': editedOne + two + brokenThree },
    );

    expect(reported(result)).toEqual([
      'modified a.js|file|a.js: [syntax-error] base head',
      'modified a.js|function|one: body base head',
    ]);
    // `two` is found in head only, and `three` in base only.
    expect(result.changes.limitations).toEqual([
      limitation('a.js', `${brokenIn('base')} ${brokenIn('head')}`, 2),
    ]);
  });

  it.each([
    ['head', 'export { one, two };\n', 'export { one, two ;\n'],
    ['base', 'export { one, two ;\n', 'export { one, two };\n'],
  ])('in an export list in %s does not change what it exports', async (side, before, after) => {
    const result = await compareFiles(
      { 'a.js': one + two + before },
      { 'a.js': one + two + after },
    );

    expect(reported(result)).toEqual(['modified a.js|file|a.js: [syntax-error] base head']);
    expect(result.changes.limitations).toEqual([limitation('a.js', brokenIn(side), 0)]);
  });

  it('in an export list gives an edited function no `exports`', async () => {
    const result = await compareFiles(
      { 'a.js': `${one + two}export { one, two };\n` },
      { 'a.js': `${editedOne + two}export { one, two ;\n` },
    );

    expect(reported(result)).toEqual([
      'modified a.js|file|a.js: [syntax-error] base head',
      'modified a.js|function|one: body base head',
    ]);
  });

  it('keeps `renamed` of a file that was also renamed', async () => {
    const result = await compareFiles(
      { 'a.js': one + two + three },
      { 'a.js': null, 'b.js': one + brokenTwo + three },
    );

    expect(result.diff.files).toMatchObject([{ status: 'renamed' }]);
    expect(reported(result)).toEqual(['modified b.js|file|b.js: renamed [syntax-error] base head']);
    expect(result.changes.limitations).toEqual([limitation('b.js', brokenIn('head'), 1)]);
  });

  it('that did not change leaves the file out when only an intact function was edited', async () => {
    const result = await compareFiles(
      { 'a.js': one + brokenTwo },
      { 'a.js': editedOne + brokenTwo },
    );

    expect(reported(result)).toEqual(['modified a.js|function|one: body base head']);
    expect(result.changes.limitations).toEqual([
      limitation('a.js', `${brokenIn('base')} ${brokenIn('head')}`, 0),
    ]);
  });

  it('does not make a class component changed through a method that is hidden', async () => {
    const app = (...title: string[]) =>
      lines(
        "import { Component } from 'react';",
        'class App extends Component {',
        '  render() { return <p />; }',
        ...title,
        '}',
      );
    const result = await compareFiles(
      { 'a.jsx': app("  title() { return 'a'; }") + one },
      { 'a.jsx': app("  title() { return 'a'; }") + brokenTwo + editedOne },
    );
    const hidden = await compareFiles(
      { 'a.jsx': app("  title() { return 'a'; }") },
      { 'a.jsx': app("  title() { return 'a' + ; }") },
    );

    expect(reported(result)).toEqual([
      'modified a.jsx|file|a.jsx: [syntax-error] base head',
      'modified a.jsx|function|one: body base head',
    ]);
    expect(reported(hidden)).toEqual(['modified a.jsx|file|a.jsx: [syntax-error] base head']);
  });

  it('elsewhere in a stylesheet leaves `rule-order` as it is', async () => {
    const [a, b, broken] = ['.a { top: 0; }', '.b { top: 1px; }', '.c { color: ; }'];
    const result = await compareFiles(
      { 'a.css': lines(a, b, broken) },
      { 'a.css': lines(b, a, broken) },
    );

    expect(reported(result)).toEqual(['modified a.css|file|a.css: rule-order base head']);
    expect(result.changes.limitations).toEqual([]);
  });

  it('is told apart from a deleted function in an intact file', async () => {
    const result = await compareFiles(
      { 'a.js': one + two, 'b.js': one + two },
      { 'a.js': one, 'b.js': one + brokenTwo },
    );

    expect(reported(result)).toEqual([
      'deleted a.js|function|two: base',
      'modified b.js|file|b.js: [syntax-error] base head',
    ]);
    expect(result.changes.limitations).toEqual([limitation('b.js', brokenIn('head'), 1)]);
  });
});

describe('a file that one revision skipped (AC16)', { timeout: 60_000 }, () => {
  it.each([
    ['head', one + two, one + two + padding, 'base'],
    ['base', one + two + padding, one + two, 'head'],
  ])('as oversized in %s keeps its entities out', async (side, before, after, analyzed) => {
    const result = await compareFiles({ 'a.js': before }, { 'a.js': after });

    expect(reported(result)).toEqual([`modified a.js|file|a.js: [not-analyzed] ${analyzed}`]);
    // The file and its two functions.
    expect(result.changes.limitations).toEqual([
      limitation('a.js', skippedIn(side, 'oversized'), 3),
    ]);
  });

  /** Indexes a commit with a limit on the number of source files. */
  const indexed = (path: string, ref: string, maxFiles: number): Promise<IndexedRevision> =>
    runStages(
      {
        snapshot: (request) => readSnapshot(request.repositoryPath, request.ref, { maxFiles }),
        parse: ({ commitSha, packages, parsable }) =>
          parseSources({ commitSha, packages, files: parsable }),
        resolvers: [],
      },
      { repositoryPath: path, ref },
    );

  it.each([
    [
      'head',
      { 'b.js': one },
      { 'a.js': two },
      ['added a.js|file|a.js: head', 'added a.js|function|two: head'],
    ],
    [
      'base',
      { 'a.js': two, 'b.js': one },
      { 'a.js': null },
      ['deleted a.js|file|a.js: base', 'deleted a.js|function|two: base'],
    ],
  ])(
    'by the file limit in %s is not reported when it is not in the diff',
    async (side, first, second, expected) => {
      const repo = createRepo();
      try {
        const baseSha = repo.commit('main', first);
        const headSha = repo.commit('main', second);
        const base = await indexed(repo.path, baseSha, 1);
        const head = await indexed(repo.path, headSha, 1);
        const diff = await readDiff(repo.path, baseSha, headSha);
        expect(diff.files.map(({ path }) => path)).toEqual(['a.js']);
        const result = await detectChanges({ base, head, diff });

        expect(written(result)).toEqual(expected);
        // `b.js` and its function.
        expect(result.limitations).toEqual([limitation('b.js', skippedIn(side, 'file-limit'), 2)]);
      } finally {
        repo.remove();
      }
    },
  );
});

describe('a package whose manifest was not read', { timeout: 60_000 }, () => {
  const small = '{ "name": "server" }\n';
  const large = `{ "name": "server", "description": "${'x'.repeat(1_048_576)}" }\n`;
  const files = { 'package.json': '{}\n', 'server/a.js': one };

  it('is neither added nor deleted', async () => {
    const lost = await compareFiles(
      { ...files, 'server/package.json': small },
      { 'server/package.json': large },
    );
    const found = await compareFiles(
      { ...files, 'server/package.json': large },
      { 'server/package.json': small },
    );

    expect(reported(lost)).toEqual([]);
    expect(reported(found)).toEqual([]);
    expect(lost.head.index.diagnostics.map(({ code }) => code)).toContain('FILE_TOO_LARGE');
  });

  it('is deleted with its manifest', async () => {
    const result = await compareFiles(
      { ...files, 'server/package.json': small },
      { 'server/package.json': null },
    );

    expect(reported(result)).toEqual(['deleted server|package|server: base']);
    expect(result.changes.limitations).toEqual([]);
  });
});

describe('an added or deleted file, and an edit without effect (AC17)', { timeout: 60_000 }, () => {
  it('reports what could be read of an added and of a deleted file', async () => {
    const [without, withBroken] = [{ 'z.js': three }, { 'z.js': three, 'a.js': one + brokenTwo }];
    const added = await compareFiles(without, withBroken);
    const deleted = await compareFiles(withBroken, { 'a.js': null });

    expect(reported(added)).toEqual([
      'added a.js|file|a.js: head',
      'added a.js|function|one: head',
    ]);
    expect(reported(deleted)).toEqual([
      'deleted a.js|file|a.js: base',
      'deleted a.js|function|one: base',
    ]);
    expect(added.changes.limitations).toEqual([limitation('a.js', brokenIn('head'), 2)]);
    expect(deleted.changes.limitations).toEqual([limitation('a.js', brokenIn('base'), 2)]);
  });

  it('gives an added file that is skipped only the limitation', async () => {
    const result = await compareFiles({ 'z.js': three }, { 'a.js': one + padding });

    expect(reported(result)).toEqual([]);
    expect(result.changes.limitations).toEqual([
      limitation('a.js', skippedIn('head', 'oversized'), 0),
    ]);
  });

  it('reports nothing for a comment beside a syntax error that did not change', async () => {
    const result = await compareFiles(
      { 'a.js': `// before\n${one}${brokenTwo}` },
      { 'a.js': `// after\n${one}${brokenTwo}` },
    );

    expect(result.diff.files).toHaveLength(1);
    expect(reported(result)).toEqual([]);
    expect(result.changes.limitations).toEqual([]);
  });

  it('reports nothing for a broken file that is not in the diff', async () => {
    const result = await compareFiles({ 'a.js': brokenTwo, 'z.js': one }, { 'z.js': editedOne });

    expect(reported(result)).toEqual(['modified z.js|function|one: body base head']);
    expect(result.changes.limitations).toEqual([]);
  });
});

describe('files that are not analyzed (AC24)', { timeout: 60_000 }, () => {
  it('gives the limitation alone when neither side is analyzed', async () => {
    const result = await compareFiles(
      { 'App.vue': '<template>a</template>\n', 'big.js': `one();\n${padding}` },
      { 'App.vue': '<template>b</template>\n', 'big.js': `two();\n${padding}` },
    );

    expect(reported(result)).toEqual([]);
    expect(result.changes.limitations).toEqual([
      limitation('App.vue', `${unreadType('base')} ${unreadType('head')}`, 0),
      limitation(
        'big.js',
        `${skippedIn('base', 'oversized')} ${skippedIn('head', 'oversized')}`,
        0,
      ),
    ]);
  });

  it('gives nothing when only the mode of such a file changed', async () => {
    const text = '<template>a</template>\n';
    const result = await compareFiles({ 'App.vue': text }, { 'App.vue': { executable: text } });

    expect(result.diff.files).toHaveLength(1);
    expect(reported(result)).toEqual([]);
    expect(result.changes.limitations).toEqual([]);
  });

  it('gives a file that is nested too deeply in head only the fallback', async () => {
    const rule = '.a { top: 0; }\n';
    // F03 reads rules up to 256 deep.
    const deep = `${'@media print {'.repeat(300)}${'}'.repeat(300)}\n`;
    const result = await compareFiles({ 'a.css': rule }, { 'a.css': rule + deep });

    expect(reported(result)).toEqual(['modified a.css|file|a.css: [not-analyzed] base']);
    // The file and `.a`.
    expect(result.changes.limitations).toEqual([
      limitation('a.css', 'In head, the file is nested too deeply.', 2),
    ]);
  });

  it('counts a script that only the resolver finds too deep as broken', async () => {
    const deep = `const deep = ${'['.repeat(600)}${']'.repeat(600)};\n`;
    const result = await compareFiles({ 'a.js': one }, { 'a.js': editedOne + deep });

    expect(reported(result)).toEqual([
      'modified a.js|file|a.js: [syntax-error] base head',
      'modified a.js|function|one: body base head',
    ]);
    expect(result.changes.limitations).toEqual([
      limitation('a.js', 'In head, the file is nested too deeply.', 1),
    ]);
  });

  it('keeps the entities of a file renamed to a type that is not parsed', async () => {
    const result = await compareFiles({ 'a.js': one + two }, { 'a.js': null, 'a.mjs': one + two });

    expect(result.diff.files).toMatchObject([{ status: 'renamed' }]);
    expect(reported(result)).toEqual(['modified a.js|file|a.js: renamed [not-analyzed] base']);
    expect(result.changes.limitations).toEqual([limitation('a.mjs', unreadType('head'), 3)]);
  });

  it.each([
    ['a type that is not parsed', 'a.mjs', 'a.js', unreadType('base')],
    ['a build folder', 'dist/a.js', 'src/a.js', skippedIn('base', 'build-output')],
  ])('keeps `renamed` of a file renamed from %s', async (_, from, to, cause) => {
    const result = await compareFiles({ [from]: one + two }, { [from]: null, [to]: one + two });

    expect(result.diff.files).toMatchObject([{ status: 'renamed', oldPath: from }]);
    expect(reported(result)).toEqual([`modified ${to}|file|a.js: renamed [not-analyzed] head`]);
    // The file and its two functions.
    expect(result.changes.limitations).toEqual([limitation(to, cause, 3)]);
  });

  it('says nothing about files that are left out by design', async () => {
    const files = (text: string) => ({
      'node_modules/m/index.js': text,
      'dist/app.js': text,
      'src/lib.min.js': text,
      'README.md': text,
    });
    const result = await compareFiles({ 'a.js': one, ...files('one();\n') }, files('two();\n'));

    expect(result.diff.files).toHaveLength(4);
    expect(reported(result)).toEqual([]);
    expect(result.changes.limitations).toEqual([]);
  });
});

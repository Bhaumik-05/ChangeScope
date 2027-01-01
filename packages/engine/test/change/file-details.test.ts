import { describe, expect, it } from 'vitest';
import { detectChanges, type IndexedRevision, parseSources } from '../../src/index.ts';
import { runStages } from '../../src/pipelines/run-indexing.ts';

// F06 T4: AC3, AC6, AC11 and the rows of AC9 for files and documents. Every expected list is worked
// out by hand from the "Detail kinds" and "Exports" tables of the spec.

/** A description, the file, its text in base and in head, and every reported entity by name. */
type Row = [string, string, string, string, Record<string, string[]>];

/** One file, parsed and indexed without Git, which takes seconds for each row. */
function revisionOf(path: string, text: string, sha: string): Promise<IndexedRevision> {
  const fileType = path.split('.').at(-1) ?? '';
  const file = { path, package: '.', fileType };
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

/** The result for one file, which is renamed when its path in head is another one. */
async function changesIn(path: string, base: string, head: string, headPath = path) {
  return detectChanges({
    base: await revisionOf(path, base, 'a'.repeat(40)),
    head: await revisionOf(headPath, head, 'b'.repeat(40)),
    diff: {
      files:
        headPath === path
          ? []
          : [
              {
                path: headPath,
                oldPath: path,
                status: 'renamed',
                fileType: headPath.split('.').at(-1) ?? '',
                binary: false,
                linesAdded: 0,
                linesDeleted: 0,
                hunks: [],
              },
            ],
      limitations: [],
    },
  });
}

/** The detail kinds of every reported entity, files included. All of them must be modified. */
async function details(path: string, base: string, head: string, headPath = path) {
  const { changedEntities, limitations } = await changesIn(path, base, head, headPath);
  expect(limitations).toEqual([]);
  expect(changedEntities.filter((e) => e.changeKind !== 'modified')).toEqual([]);
  expect(changedEntities.filter((e) => e.fallbackReason !== undefined)).toEqual([]);
  return Object.fromEntries(
    changedEntities.map((e) => [e.key.slice(e.key.lastIndexOf('|') + 1), e.detailKinds]),
  );
}

const check = async (_: string, path: string, base: string, head: string, expected: object) =>
  expect(await details(path, `${base}\n`, `${head}\n`)).toEqual(expected);

describe('imports (AC9)', { timeout: 60_000 }, () => {
  it.each<Row>([
    ['an `import` added', 'a.js', '', 'import x from "x";', { 'a.js': ['imports'] }],
    [
      'another specifier',
      'a.js',
      'import x from "x";',
      'import x from "y";',
      { 'a.js': ['imports'] },
    ],
    [
      'another name',
      'a.ts',
      'import { a } from "x";',
      'import { a, b } from "x";',
      { 'a.ts': ['imports'] },
    ],
    ['a `require` added', 'a.js', '', "const x = require('x');", { 'a.js': ['imports'] }],
    [
      'a `require` added to a statement of others',
      'a.js',
      "const x = require('x');",
      "const x = require('x'), { y } = require('y').z;",
      { 'a.js': ['imports'] },
    ],
    [
      'an awaited `import()` added',
      'a.js',
      '',
      "const { x } = await import('x');",
      { 'a.js': ['imports'] },
    ],
    [
      'an `import … = require` added',
      'a.ts',
      '',
      "import x = require('x');",
      { 'a.ts': ['imports'] },
    ],
    [
      'an `export … from` added, which is an export statement and an import record',
      'a.js',
      '',
      "export { x } from './x';",
      { 'a.js': ['imports'] },
    ],
    [
      'a `require` inside another statement',
      'a.js',
      'app.use(one);',
      "app.use(one);\napp.use(require('./r'));",
      { 'a.js': ['body', 'imports'] },
    ],
    [
      'a `require` in a block',
      'a.js',
      'if (a) { go(); }',
      "if (a) { go(); const b = require('b'); }",
      { 'a.js': ['body', 'imports'] },
    ],
    [
      'an `@import` added',
      'a.css',
      'p { color: red; }',
      '@import "b.css";\np { color: red; }',
      { 'a.css': ['imports'] },
    ],
    [
      'another `@import`',
      'a.css',
      '@import url("b.css");',
      '@import url("c.css");',
      { 'a.css': ['imports'] },
    ],
    [
      'a `require` in a function alone, which is not the file',
      'a.js',
      'function f() {}',
      "function f() { require('x'); }",
      { f: ['body'] },
    ],
  ])('%s', check);
});

describe('exports (AC9, AC11)', { timeout: 60_000 }, () => {
  it.each<Row>([
    [
      '`export` added to a function',
      'a.js',
      'function a() {}',
      'export function a() {}',
      { a: ['exports'] },
    ],
    [
      'a function added to `module.exports`',
      'a.js',
      'function a() {}\nfunction b() {}\nmodule.exports = { b };',
      'function a() {}\nfunction b() {}\nmodule.exports = { b, a };',
      { a: ['exports'], 'a.js': ['exports'] },
    ],
    [
      'a function added to an export list',
      'a.js',
      'function a() {}\nfunction b() {}\nexport { b };',
      'function a() {}\nfunction b() {}\nexport { b, a };',
      { a: ['exports'], 'a.js': ['exports'] },
    ],
    [
      'an export list that renames',
      'a.js',
      'function a() {}\nexport { a };',
      'function a() {}\nexport { a as b };',
      { 'a.js': ['exports'] },
    ],
    [
      'an export list that makes it the default',
      'a.js',
      'function a() {}\nexport { a };',
      'function a() {}\nexport { a as default };',
      { 'a.js': ['exports'] },
    ],
    [
      '`export` to `export default`',
      'a.js',
      'export function a() {}',
      'export default function a() {}',
      { a: ['declaration'] },
    ],
    [
      'a property that is no function added to `module.exports`',
      'a.js',
      'module.exports = { a: 1 };',
      'module.exports = { a: 1, b: 2 };',
      { 'a.js': ['exports'] },
    ],
    [
      'an assignment to `exports.x` added',
      'a.js',
      'go();',
      'go();\nexports.x = compute();',
      { 'a.js': ['exports'] },
    ],
    [
      'an `export default` of an expression added',
      'a.js',
      'go();',
      'go();\nexport default compute();',
      { 'a.js': ['exports'] },
    ],
    ['an `export =` added', 'a.ts', 'go();', 'go();\nexport = go;', { 'a.ts': ['exports'] }],
    [
      'an imported name exported by keyword',
      'a.js',
      "const x = require('x');",
      "export const x = require('x');",
      { 'a.js': ['exports'] },
    ],
    [
      'a `require` that is exported',
      'a.js',
      'go();',
      "go();\nmodule.exports = require('./x');",
      { 'a.js': ['exports', 'imports'] },
    ],
  ])('%s', check);
});

describe('body (AC6, AC9)', { timeout: 60_000 }, () => {
  it.each<Row>([
    [
      'a module-level statement (AC6)',
      'a.js',
      'const app = make();\nfunction f() {}\napp.listen(1);',
      'const app = make();\nfunction f() {}\napp.listen(2);',
      { 'a.js': ['body'] },
    ],
    [
      'an anonymous default object, with the same export records',
      'a.js',
      'export default { a: 1 };',
      'export default { a: 2 };',
      { 'a.js': ['body'] },
    ],
    [
      'two imports in another order',
      'a.js',
      'import "x";\nimport "y";',
      'import "y";\nimport "x";',
      { 'a.js': ['body'] },
    ],
    [
      'an import and a statement',
      'a.js',
      'go(1);',
      'import x from "x";\ngo(2);',
      { 'a.js': ['body', 'imports'] },
    ],
    [
      'an import and an export',
      'a.js',
      'go(1);',
      'import x from "x";\ngo(1);\nexport { x };',
      { 'a.js': ['exports', 'imports'] },
    ],
    [
      'an at-rule of a stylesheet that is no rule',
      'a.css',
      '@import "b.css";\n@font-face { font-family: a; }',
      '@import "b.css";\n@font-face { font-family: b; }',
      { 'a.css': ['body'] },
    ],
  ])('%s', check);
});

describe('a statement and an exported function (AC9)', { timeout: 60_000 }, () => {
  it('gives the file exactly `body` and `exports`, because its own tokens differ', async () => {
    const { changedEntities } = await changesIn(
      'a.js',
      'go(1);\n',
      'go(2);\nexport function f() {}\n',
    );

    expect(changedEntities.map((e) => [e.changeKind, e.key, e.detailKinds])).toEqual([
      ['modified', '.|a.js|file|a.js', ['body', 'exports']],
      ['added', '.|a.js|function|f', []],
    ]);
  });
});

describe('documents (AC9)', { timeout: 60_000 }, () => {
  const page = (inside: string) => `<!doctype html>\n<html><body>${inside}</body></html>`;

  it.each<Row>([
    ['text', 'a.html', page('<p>a</p>'), page('<p>b</p>'), { 'a.html': ['markup'] }],
    [
      'an attribute that is no address',
      'a.html',
      page('<img src="a.png"><script src="a.js"></script>'),
      page('<img src="b.png"><script src="a.js"></script>'),
      { 'a.html': ['markup'] },
    ],
    [
      'the address of a script',
      'a.html',
      page('<script src="a.js"></script>'),
      page('<script src="b.js"></script>'),
      { 'a.html': ['resource-links'] },
    ],
    [
      'the address of a stylesheet',
      'a.html',
      page('<link rel="stylesheet" href="a.css">'),
      page('<link rel="stylesheet" href="b.css">'),
      { 'a.html': ['resource-links'] },
    ],
    [
      'an address that a template fills in',
      'a.html',
      page('<script src="{{ one }}"></script>'),
      page('<script src="{{ two }}"></script>'),
      { 'a.html': ['resource-links'] },
    ],
    [
      'two scripts in another order',
      'a.html',
      page('<script src="a.js"></script><script src="b.js"></script>'),
      page('<script src="b.js"></script><script src="a.js"></script>'),
      { 'a.html': ['resource-links'] },
    ],
    [
      'the address of a link that is no stylesheet',
      'a.html',
      page('<link rel="icon" href="a.ico">'),
      page('<link rel="icon" href="b.ico">'),
      { 'a.html': ['markup'] },
    ],
    [
      'an address and text',
      'a.html',
      page('<p>a</p><script src="a.js"></script>'),
      page('<p>b</p><script src="b.js"></script>'),
      { 'a.html': ['markup', 'resource-links'] },
    ],
    [
      'a script added, whose tag is markup',
      'a.html',
      page('<p>a</p>'),
      page('<p>a</p><script src="a.js"></script>'),
      { 'a.html': ['markup', 'resource-links'] },
    ],
    [
      'an inline script',
      'a.html',
      page('<script>go(1)</script>'),
      page('<script>go(2)</script>'),
      { 'a.html': ['markup'] },
    ],
  ])('%s', check);
});

describe('renamed (AC9)', { timeout: 60_000 }, () => {
  it('gives an unedited file and document exactly `renamed`', async () => {
    const script = 'import x from "x";\nexport function f() {}\ngo();\n';
    expect(await details('a.js', script, script, 'b.js')).toEqual({ 'b.js': ['renamed'] });
    const page = '<p>a</p>\n';
    expect(await details('a.html', page, page, 'b.html')).toEqual({ 'b.html': ['renamed'] });
  });

  it('adds what else differs in the own tokens of the file', async () => {
    expect(await details('a.js', 'import "./x";\n', 'import "../x";\n', 'lib/b.js')).toEqual({
      'b.js': ['imports', 'renamed'],
    });
  });

  it('does not count the records of code that belongs to an entity', async () => {
    const [base, head] = ['go();\nfunction f() {}\n', "go();\nfunction f() { require('x'); }\n"];
    expect(await details('a.js', base, head, 'b.js')).toEqual({
      'b.js': ['renamed'],
      f: ['body'],
    });
  });
});

describe('edits that say nothing (AC3)', { timeout: 60_000 }, () => {
  it.each<Row>([
    [
      'a script',
      'a.js',
      "import x from 'x';\nconst o = { a: 1 };\nfunction f(a, b) { return 'c'; }\ngo('d', [1, 2]);\nmodule.exports = { f };",
      '// new\nimport x from "x";\n\nconst o = {\n  a: 1,\n};\nfunction f(\n  a,\n  b,\n) {\n  /* why */ return "c";\n}\ngo("d", [1, 2,]);\nmodule.exports = {\n  f,\n};',
      {},
    ],
    [
      'an HTML file',
      'a.html',
      "<!doctype html>\n<html><body><p class='a'>a b</p><script src='a.js'></script></body></html>",
      '<!doctype html>\n<!-- new -->\n<html>\n  <body>\n    <p class="a">a\n b</p>\n    <script src="a.js"></script>\n  </body>\n</html>',
      {},
    ],
    [
      'a stylesheet',
      'a.css',
      "@import 'b.css';\n.a { content: 'x'; color: red; }\n@font-face { font-family: 'c'; }",
      '/* new */\n@import "b.css";\n\n.a {\n  content: "x";\n  color: red;\n}\n@font-face {\n  font-family: "c";\n}',
      {},
    ],
  ])('%s', check);
});

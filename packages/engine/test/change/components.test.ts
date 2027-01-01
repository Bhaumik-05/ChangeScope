import { describe, expect, it } from 'vitest';
import {
  type ChangeResult,
  type Comparison,
  detectChanges,
  type IndexedRevision,
  parseSources,
} from '../../src/index.ts';
import { runStages } from '../../src/pipelines/run-indexing.ts';
import { resolveScripts } from '../../src/resolve/resolve-scripts.ts';
import { compareFiles, lines } from './helpers.ts';

// F06 T6: AC10, AC12 and AC13. Every expected list is worked out by hand from the "Detail kinds"
// table and "Class components" of the spec, and from "Choices" of the plan.

type Files = Record<string, string>;

/** One revision, parsed and resolved without Git, which takes seconds for each case. */
function revisionOf(texts: Files, sha: string): Promise<IndexedRevision> {
  const files = Object.entries(texts).map(([path, text]) => ({
    path,
    package: '.',
    fileType: path.split('.').at(-1) ?? '',
    text,
  }));
  return runStages(
    {
      snapshot: () => ({
        commitSha: sha,
        files: files.map(({ text, ...file }) => ({
          ...file,
          role: 'source',
          roleEvidence: [],
          contentHash: `${sha}-text`,
        })),
        parsable: files.map((file) => ({ ...file, layer: 'unclassified' })),
        packages: [],
        testFiles: [],
        configFiles: [],
        limitations: [],
      }),
      parse: ({ commitSha, packages, parsable }) =>
        parseSources({ commitSha, packages, files: parsable }),
      resolvers: [
        ({ snapshot, parse }) =>
          resolveScripts({
            commitSha: snapshot.commitSha,
            files: snapshot.files,
            parsable: snapshot.parsable,
            packages: snapshot.packages,
            configs: snapshot.configFiles,
            parsed: parse,
          }),
      ],
    },
    { repositoryPath: '.', ref: sha },
  );
}

/** Every reported entity: the kind of change, the key without its package, and the detail kinds. */
const written = ({ changedEntities }: ChangeResult) =>
  changedEntities.map((e) =>
    `${e.changeKind} ${e.key.slice(2)}: ${e.detailKinds.join(' ')}`.trimEnd(),
  );

/** What F06 reports between two sets of files, none of which is renamed. */
async function reported(base: Files, head: Files): Promise<string[]> {
  return written(
    await detectChanges({
      base: await revisionOf(base, 'a'.repeat(40)),
      head: await revisionOf(head, 'b'.repeat(40)),
      diff: { files: [], limitations: [] },
    }),
  );
}

const one = 'export function One() { return <i />; }';
const two = 'export function Two() { return <b />; }';
const pageOf = (...body: string[]) =>
  lines(
    "import { One } from './one.jsx';",
    "import { Two } from './two.jsx';",
    'export function Page() {',
    ...body,
    '}',
  );
const withParts = (page: string, parts: Files = {}): Files => ({
  'one.jsx': lines(one),
  'two.jsx': lines(two),
  'page.jsx': page,
  ...parts,
});

describe('component-use (AC10)', { timeout: 60_000 }, () => {
  const renderingOne = pageOf('return <p><One /></p>;');
  const renderingBoth = pageOf('return <p><One /><Two /></p>;');

  it('is given with `markup` when a component renders another one more or less', async () => {
    expect(await reported(withParts(renderingOne), withParts(renderingBoth))).toEqual([
      'modified page.jsx|component|Page: component-use markup',
    ]);
    expect(await reported(withParts(renderingBoth), withParts(renderingOne))).toEqual([
      'modified page.jsx|component|Page: component-use markup',
    ]);
  });

  it('is given when one component takes the place of another', async () => {
    expect(
      await reported(withParts(renderingOne), withParts(pageOf('return <p><Two /></p>;'))),
    ).toEqual(['modified page.jsx|component|Page: component-use markup']);
  });

  it('is not given when the same components are rendered', async () => {
    // Rendered twice, and in another order.
    const head = pageOf('return <p><Two /><One /><One /></p>;');

    expect(await reported(withParts(renderingBoth), withParts(head))).toEqual([
      'modified page.jsx|component|Page: markup',
    ]);
  });

  it('is given to a method of a class component, and not to one of an ordinary class', async () => {
    const page = (base: string, markup: string) =>
      lines(
        "import { Component } from 'react';",
        "import { One } from './one.jsx';",
        "import { Two } from './two.jsx';",
        `class Page extends ${base} {`,
        `  render() { return <p>${markup}</p>; }`,
        '}',
      );
    const run = (base: string) =>
      reported(withParts(page(base, '<One />')), withParts(page(base, '<One /><Two />')));

    expect(await run('Component')).toEqual([
      'modified page.jsx|component|Page: member',
      'modified page.jsx|method|Page.render: component-use markup',
    ]);
    expect(await run('Set')).toEqual(['modified page.jsx|method|Page.render: markup']);
  });

  it('does not report an unchanged component whose rendered component was deleted', async () => {
    const head = withParts(renderingBoth, { 'two.jsx': '' });

    expect(await reported(withParts(renderingBoth), head)).toEqual([
      'deleted two.jsx|component|Two:',
    ]);
  });

  it('is given to an edited component whose rendered component was deleted', async () => {
    const head = withParts(pageOf('log();', 'return <p><One /><Two /></p>;'), { 'two.jsx': '' });

    expect(await reported(withParts(renderingBoth), head)).toEqual([
      'modified page.jsx|component|Page: body component-use',
      'deleted two.jsx|component|Two:',
    ]);
  });

  it.each([
    ['is not reported when it is unchanged', [], []],
    ['has no `component-use` when it is edited', ['log();'], ['page.jsx|component|Page: body']],
  ])('a component whose rendered component is in a renamed file %s', async (_, added, expected) => {
    const base = withParts(renderingBoth);
    const head = pageOf(...added, 'return <p><One /><Two /></p>;').replace('./two.', './moved.');
    const result: Comparison = await compareFiles(base, {
      'two.jsx': null,
      'moved.jsx': lines(two),
      'page.jsx': head,
    });

    expect(written(result.changes)).toEqual([
      'modified moved.jsx|file|moved.jsx: renamed',
      ...expected.map((entry) => `modified ${entry}`),
      'modified page.jsx|file|page.jsx: imports',
    ]);
  });

  it('ignores a rendered component that a syntax error hides on either side', async () => {
    const intact = withParts(renderingBoth);
    const broken = withParts(pageOf('log();', 'return <p><One /><Two /></p>;'), {
      'two.jsx': 'export function Two() { return <b /> + ; }\n',
    });
    const ofPage = (all: string[]) => all.filter((entry) => entry.includes('page.jsx'));

    expect(ofPage(await reported(intact, broken))).toEqual([
      'modified page.jsx|component|Page: body',
    ]);
    expect(ofPage(await reported(broken, intact))).toEqual([
      'modified page.jsx|component|Page: body',
    ]);
  });

  it('still counts another component when one is hidden by a syntax error', async () => {
    const head = withParts(pageOf('return <p><Two /></p>;'), {
      'two.jsx': 'export function Two() { return <b /> + ; }\n',
    });

    expect(await reported(withParts(renderingBoth), head)).toContain(
      'modified page.jsx|component|Page: component-use markup',
    );
  });

  describe('through a file that exports it again', () => {
    const app = (...body: string[]) =>
      lines(
        "import { Button, Card } from './ui';",
        'export function App() {',
        ...body,
        '  return <p><Button /><Card /></p>;',
        '}',
      );
    const filesOf = (page: string, ...exported: string[]): Files => ({
      'app.jsx': page,
      'ui/Button.jsx': 'export function Button() { return <i />; }\n',
      'ui/Card.jsx': 'export function Card() { return <b />; }\n',
      'ui/index.js': lines("export { Button } from './Button.jsx';", ...exported),
    });
    const intact = "export { Card } from './Card.jsx';";
    const broken = "export { Card from './Card.jsx';";
    const ofApp = (all: string[]) => all.filter((entry) => entry.includes('app.jsx'));

    it.each([
      ['head', intact, broken],
      ['base', broken, intact],
    ])('ignores a link that a syntax error there hides in %s', async (side, before, after) => {
      const [base, head] = [filesOf(app(), before), filesOf(app('log();'), after)];
      const hidden = await revisionOf(side === 'head' ? head : base, 'c'.repeat(40));
      const rendered = hidden.index.dependencies.filter((d) => d.type === 'RENDERS');
      expect(rendered.map((d) => d.targetId)).not.toContainEqual(expect.stringMatching(/Card$/));

      expect(ofApp(await reported(base, head))).toEqual(['modified app.jsx|component|App: body']);
    });

    it('counts a link that is missing because the intact file no longer exports it', async () => {
      const [base, head] = [filesOf(app(), intact), filesOf(app('log();'))];

      expect(ofApp(await reported(base, head))).toEqual([
        'modified app.jsx|component|App: body component-use',
      ]);
    });

    it('counts a component of its own file while another import is broken', async () => {
      const page = (own: string) =>
        lines(
          "import { Card } from './ui';",
          'function Own() { return <i />; }',
          `export function App() { return <p>${own}<Card /></p>; }`,
        );

      expect(
        ofApp(await reported(filesOf(page('<Own />'), intact), filesOf(page(''), broken))),
      ).toEqual(['modified app.jsx|component|App: component-use markup']);
    });
  });

  it('ignores the links that are missing because its own file is nested too deeply', async () => {
    const deep = `const deep = ${'['.repeat(600)}${']'.repeat(600)};\n`;
    const head = pageOf('log();', 'return <p><One /><Two /></p>;') + deep;
    const revision = await revisionOf(withParts(head), 'b'.repeat(40));
    // F03 reads the file and F04 leaves it out.
    expect(revision.index.entities.some((e) => e.qualifiedName === 'Page')).toBe(true);
    expect(revision.index.dependencies.filter((d) => d.type === 'RENDERS')).toEqual([]);

    expect(await reported(withParts(renderingBoth), withParts(head))).toContain(
      'modified page.jsx|component|Page: body',
    );
  });
});

/** A file with one class, whose members are given. */
const classOf = (base: string, ...members: string[]): Files => ({
  'a.jsx': lines(
    "import { Component, PureComponent } from 'react';",
    `class App extends ${base} {`,
    ...members,
    '}',
  ),
});
const render = 'render() { return <p />; }';

/** A change of the members of a class, and what is reported beside the class itself. */
const memberChanges: [string, string[], string[], string][] = [
  [
    'edited',
    [render, 'load() { return 1; }'],
    [render, 'load() { return 2; }'],
    'modified a.jsx|method|App.load: body',
  ],
  ['added', [render], [render, 'load() {}'], 'added a.jsx|method|App.load:'],
  ['deleted', [render, 'load() {}'], [render], 'deleted a.jsx|method|App.load:'],
];

describe('member (AC12)', { timeout: 60_000 }, () => {
  it.each(memberChanges)('is given when a method is %s', async (_, base, head, method) => {
    expect(await reported(classOf('Component', ...base), classOf('Component', ...head))).toEqual([
      'modified a.jsx|component|App: member',
      method,
    ]);
  });

  it.each([
    ['in a method', 'App.render.pick', (f: string) => `render() { ${f} return <p />; }`],
    [
      'two levels deep',
      'App.render.outer.pick',
      (f: string) => `render() { function outer() { ${f} } return <p />; }`,
    ],
  ])('is given when a named function nested %s is edited', async (_, name, wrap) => {
    const of = (value: number) =>
      classOf('Component', wrap(`function pick() { return ${value}; }`));

    expect(await reported(of(1), of(2))).toEqual([
      'modified a.jsx|component|App: member',
      `modified a.jsx|function|${name}: body`,
    ]);
  });

  it('is given when a named function inside a class field is edited', async () => {
    const of = (value: number) =>
      classOf('Component', `load = wrap(() => { function pick() { return ${value}; } pick(); });`);

    expect(await reported(of(1), of(2))).toEqual([
      'modified a.jsx|component|App: member',
      'modified a.jsx|function|App.pick: body',
    ]);
  });

  it('is given once, with `declaration`, when `extends` changed as well', async () => {
    const base = classOf('Component', render, 'load() { return 1; }');
    const head = classOf('PureComponent', render, 'load() { return 2; }');

    expect(await reported(base, head)).toEqual([
      'modified a.jsx|component|App: declaration member',
      'modified a.jsx|method|App.load: body',
    ]);
  });

  it('is given only to the component that holds the method', async () => {
    const of = (value: number): Files => ({
      'a.jsx': lines(
        "import { Component } from 'react';",
        'class App extends Component { load() { return 0; } }',
        `class Other extends Component { load() { return ${value}; } }`,
      ),
    });

    expect(await reported(of(1), of(2))).toEqual([
      'modified a.jsx|component|Other: member',
      'modified a.jsx|method|Other.load: body',
    ]);
  });

  it.each([
    ['a named class', 'class Inner { get() { return VALUE; } }', 'App.render.Inner.get'],
    ['an unnamed class', 'use(class { get() { return VALUE; } });', 'App.render.get'],
  ])('is not given for a method of %s written in a method', async (_, inner, name) => {
    const of = (value: string) =>
      classOf('Component', `render() { ${inner.replace('VALUE', value)} return <p />; }`);

    expect(await reported(of('1'), of('2'))).toEqual([`modified a.jsx|method|${name}: body`]);
  });

  it('is not given when methods only change places', async () => {
    const base = classOf('Component', render, 'load() {}');
    const head = classOf('Component', 'load() {}', render);

    expect(await reported(base, head)).toEqual([]);
  });

  it('is not given to a component that is added or deleted', async () => {
    const none = { 'a.jsx': "import { Component, PureComponent } from 'react';\n" };
    const some = classOf('Component', render);

    expect(await reported(none, some)).toEqual([
      'added a.jsx|component|App:',
      'added a.jsx|method|App.render:',
    ]);
    expect(await reported(some, none)).toEqual([
      'deleted a.jsx|component|App:',
      'deleted a.jsx|method|App.render:',
    ]);
  });

  it('is not given to a component that was a function before', async () => {
    const before = {
      'a.jsx': lines(
        "import { Component, PureComponent } from 'react';",
        'function App() { return <p />; }',
      ),
    };

    expect(await reported(before, classOf('Component', render))).toEqual([
      'modified a.jsx|component|App: declaration',
      'added a.jsx|method|App.render:',
    ]);
  });
});

describe('an ordinary class (AC13)', { timeout: 60_000 }, () => {
  it.each(memberChanges)('is not reported when a method is %s', async (_, base, head, method) => {
    expect(await reported(classOf('Set', ...base), classOf('Set', ...head))).toEqual([method]);
  });
});

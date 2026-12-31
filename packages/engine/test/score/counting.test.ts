import type { Layer } from '@cs/contracts';
import { describe, expect, it } from 'vitest';
import type { ImpactInput } from '../../src/index.ts';
import { compareFiles, lines } from '../change/helpers.ts';
import { analyze, BASE, HEAD, linked } from '../impact/helpers.ts';
import { score } from './helpers.ts';

// F08 T6: what the factors count (decision 0006). Every expected number is worked out by hand from
// the sample or the links of its test.

type Change = ImpactInput['changes']['changedEntities'][number];

/** The measured values of the three factors that leave out changed entities. */
function countsOf(input: ImpactInput) {
  const { AFFECTED_ENTITIES, DIRECT_DEPENDENTS, IMPACT_DISTANCE } = score(input).factors;
  return [AFFECTED_ENTITIES?.[0], DIRECT_DEPENDENTS?.[0], IMPACT_DISTANCE?.[0]];
}

/** Sets the layers of entities in both revisions, by the names in the links. */
function withLayers(input: ImpactInput, layers: Record<string, Layer>): ImpactInput {
  for (const { index } of [input.base, input.head]) {
    for (const entity of index.entities) entity.layer = layers[entity.name] ?? entity.layer;
  }
  return input;
}

const layersReached = (input: ImpactInput) => score(input).factors.LAYERS_REACHED?.[0];

describe('entities that were changed themselves, in real code (AC4)', { timeout: 60_000 }, () => {
  const count = 30;
  const chain = Array.from({ length: count }, (_, i) =>
    i + 1 < count
      ? `function f${i + 1}() { return f${i + 2}(); }`
      : `function f${i + 1}() { return 1; }`,
  );
  const other = 'function other() { return 0; }';

  it('do not count when 30 added functions call each other', async () => {
    const input = await compareFiles({ 'a.js': lines(other) }, { 'a.js': lines(other, ...chain) });

    // All but the last, which calls nothing.
    expect(analyze(input).impacts).toHaveLength(count - 1);
    expect(countsOf(input)).toEqual([0, 0, 0]);
  });

  it('leave one unchanged function that calls the first of them', async () => {
    const user = 'function user() { return f1(); }';
    const input = await compareFiles({ 'a.js': lines(user) }, { 'a.js': lines(user, ...chain) });

    expect(countsOf(input)).toEqual([1, 1, 1]);
  });

  it('do not include a file that was only renamed', async () => {
    const page = lines("import './core.js';", 'console.log("page");');
    const input = await compareFiles(
      { 'core.js': 'console.log(1);\n', 'old.js': page },
      { 'core.js': 'console.log(2);\n', 'old.js': null, 'new.js': page },
    );

    expect(input.changes.changedEntities.map(({ detailKinds }) => detailKinds)).toContainEqual([
      'renamed',
    ]);
    expect(countsOf(input)).toEqual([1, 1, 1]);
  });

  it('include a class component whose `render` was edited, but not its page', async () => {
    const panel = (tag: string) =>
      lines(
        "import { Component } from 'react';",
        'export class Panel extends Component {',
        `  render() { return <${tag} />; }`,
        '}',
      );
    const input = await compareFiles(
      {
        'Panel.jsx': panel('p'),
        'Page.jsx': lines(
          "import { Panel } from './Panel.jsx';",
          'export function Page() { return <Panel />; }',
        ),
      },
      { 'Panel.jsx': panel('b') },
    );

    expect(countsOf(input)).toEqual([1, 1, 1]);
  });

  it('do not count when deleted functions call each other', async () => {
    const input = await compareFiles({ 'a.js': lines(other, ...chain) }, { 'a.js': lines(other) });

    expect(analyze(input).impacts).toHaveLength(count - 1);
    expect(countsOf(input)).toEqual([0, 0, 0]);
  });

  it.each(['n.js', 'n.ts', 'n.tsx'])(
    'are matched as F06 does it after a rename to %s',
    async (to) => {
      // Both `x` use `a`. They swap places, and the one that was first is edited, so the other one is
      // unchanged and counts. So does the file, which was only renamed and calls the edited one.
      const file = (first: string, second: string) =>
        lines(
          "import { a } from './a';",
          `if (process.env.A) { function x(p) { ${first} } x(1); }`,
          `else { function x(p) { ${second} } }`,
          'export const table = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(String);',
          'export const more = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(Number);',
        );
      const input = await compareFiles(
        {
          'a.js': lines('export function a(p) { return 1; }'),
          'm.js': file('return a(p) + 1;', 'const t = p; return a(t);'),
        },
        {
          'a.js': lines('export function a(p) { return 2; }'),
          'm.js': null,
          [to]: file('const t = p; return a(t);', 'return a(p) + 100;'),
        },
      );

      expect(
        input.changes.changedEntities.map(({ key, detailKinds }) => [key, detailKinds]),
      ).toEqual([
        ['.|a.js|function|a', ['body']],
        [`.|${to}|file|${to}`, ['renamed']],
        [`.|${to}|function|x#2`, ['body']],
      ]);
      expect(countsOf(input)[0]).toBe(2);
    },
  );
});

describe('direct dependents (AC5)', () => {
  const direct = (input: ImpactInput) => score(input).factors.DIRECT_DEPENDENTS?.[0];
  const [base, head] = [
    ['a -> s', 'b -> s'],
    ['b -> s', 'c -> s'],
  ] as const;

  it('are joined over both revisions, and one in both counts once', () => {
    expect(direct(linked(base, ['s'], head))).toBe(3);
  });

  it('leave out callers that were changed themselves', () => {
    expect(direct(linked(base, ['s', 'a', 'c'], head))).toBe(1);
  });

  it('count a caller with two links once', () => {
    expect(direct(linked(['a -> s', 'a -> s REFERENCES'], ['s']))).toBe(1);
  });

  it('leave out a caller in a test file', () => {
    expect(direct(linked(['a -> s', 'testA -> s'], ['s']))).toBe(1);
  });

  it('are those of the changed entity that has the most', () => {
    const links = ['a -> s', 'b -> s', 'c -> t', 'd -> t', 'e -> t'];

    expect(direct(linked(links, ['s', 't']))).toBe(3);
  });
});

it('counts an entity once that is affected in both revisions, at its largest distance (AC6)', () => {
  // `x` and `y` are affected in head only, so there are three in all.
  const input = linked(['user -> s'], ['s'], ['user -> x', 'x -> y', 'y -> s']);

  expect(analyze(input).affected.find(({ key }) => key === 'user')).toMatchObject({
    base: { distance: 1 },
    head: { distance: 3 },
  });
  const { AFFECTED_ENTITIES, IMPACT_DISTANCE } = score(input).factors;
  expect(AFFECTED_ENTITIES?.[0]).toBe(3);
  expect(IMPACT_DISTANCE?.[0]).toBe(3);
});

it('takes the largest distance of base too (AC6)', () => {
  const input = linked(['user -> x', 'x -> y', 'y -> s'], ['s'], ['user -> s']);

  expect(score(input).factors.IMPACT_DISTANCE?.[0]).toBe(3);
});

describe('layers (AC7)', () => {
  it('are those of the changed and the affected entities', () => {
    const layers = { s: 'shared', a: 'client', b: 'server' } as const;

    expect(layersReached(withLayers(linked(['a -> s', 'b -> s'], ['s']), layers))).toBe(3);
  });

  it('include that of a changed entity that nothing uses', () => {
    expect(layersReached(withLayers(linked([], ['s']), { s: 'client' }))).toBe(1);
  });

  it('are those in head, or in base for a deleted entity', () => {
    const input = linked([], ['s']);
    for (const entity of input.base.index.entities) entity.layer = 'client';
    for (const entity of input.head.index.entities) entity.layer = 'unclassified';
    expect(layersReached(input)).toBe(0);

    const [changed] = input.changes.changedEntities as [Change];
    const { headId: _, ...inBase } = changed;
    input.changes.changedEntities = [{ ...inBase, changeKind: 'deleted' }];
    expect(layersReached(input)).toBe(1);
  });

  it('do not include test and unclassified', () => {
    const input = withLayers(linked([], ['s', 't']), { s: 'test', t: 'unclassified' });

    expect(layersReached(input)).toBe(0);
  });

  it('do not include that of a file that was only renamed', { timeout: 60_000 }, async () => {
    const view = lines("import 'react';", 'console.log("view");');
    const server = (port: number) => lines("import 'express';", `console.log(${port});`);
    const input = await compareFiles(
      { 'old.js': view, 'app.js': server(1) },
      { 'old.js': null, 'new.js': view, 'app.js': server(2) },
    );

    expect(input.head.index.entities.find(({ path }) => path === 'new.js')?.layer).toBe('client');
    // Only the server.
    expect(layersReached(input)).toBe(1);
  });
});

describe('changed interfaces (AC8)', () => {
  const interfaces = (input: ImpactInput) => score(input).factors.CHANGED_INTERFACES;

  it('count each signature, schema and route once, and an edited path twice', () => {
    const input = linked([], ['f', 'g', 'schema', 'oldRoute', 'newRoute']);
    const [f, g, schema] = input.changes.changedEntities as [Change, Change, Change];
    // F06 gives one `schema` however many fields changed, and two endpoints for an edited path.
    input.changes.changedEntities = [
      { ...f, detailKinds: ['signature'] },
      { ...g, detailKinds: ['body', 'signature'] },
      { ...schema, detailKinds: ['schema'] },
      {
        key: 'oldRoute',
        changeKind: 'deleted',
        detailKinds: ['route'],
        baseId: `${BASE}:oldRoute`,
      },
      { key: 'newRoute', changeKind: 'added', detailKinds: ['route'], headId: `${HEAD}:newRoute` },
    ];

    expect(interfaces(input)).toEqual([5, 20]);
  });

  it('do not count bodies, or added and deleted functions', { timeout: 60_000 }, async () => {
    const input = await compareFiles(
      { 'a.js': lines('function edited() { return 1; }', 'function gone(a) { return a; }') },
      { 'a.js': lines('function edited() { return 2; }', 'function fresh(b, c) { return b; }') },
    );

    expect(input.changes.changedEntities.map(({ changeKind }) => changeKind).sort()).toEqual([
      'added',
      'deleted',
      'modified',
    ]);
    expect(interfaces(input)).toEqual([0, 0]);
  });

  it('do not count a changed signature in a test file', { timeout: 60_000 }, async () => {
    const input = await compareFiles(
      { 'a.test.js': lines('function helper(a) { return 1; }') },
      { 'a.test.js': lines('function helper(a, b) { return 1; }') },
    );

    expect(input.changes.changedEntities.map(({ detailKinds }) => detailKinds)).toEqual([
      ['signature'],
    ]);
    expect(interfaces(input)).toEqual([0, 0]);
  });
});

describe('added complexity (AC9)', { timeout: 60_000 }, () => {
  /** A function of the given complexity: one, and one more for each `if`. */
  const fn = (name: string, complexity: number) =>
    `function ${name}(a) { ${'if (a) a(); '.repeat(complexity - 1)}return '${name}'; }`;
  const complexity = async (...args: Parameters<typeof compareFiles>) =>
    score(await compareFiles(...args)).factors.ADDED_COMPLEXITY;

  it('is the sum over modified, added and deleted functions', async () => {
    expect(
      await complexity(
        { 'a.js': lines(fn('more', 1), fn('less', 3), fn('gone', 2)) },
        { 'a.js': lines(fn('more', 5), fn('less', 2), fn('fresh', 3)) },
      ),
    ).toEqual([4, 8]);
  });

  it('can be negative, and then gives no points', async () => {
    expect(
      await complexity({ 'a.js': lines(fn('less', 5)) }, { 'a.js': lines(fn('less', 2)) }),
    ).toEqual([-3, 0]);
  });

  it('leaves out a function in a test file', async () => {
    expect(
      await complexity(
        { 'a.test.js': lines(fn('helper', 1)) },
        { 'a.test.js': lines(fn('helper', 5)) },
      ),
    ).toEqual([0, 0]);
  });

  it('leaves out a function that was deleted from a test file', async () => {
    expect(
      await complexity(
        { 'a.test.js': lines(fn('stays', 1), fn('gone', 5)) },
        { 'a.test.js': lines(fn('stays', 1)) },
      ),
    ).toEqual([0, 0]);
  });

  it('is 0 for a function that moved to another file', async () => {
    const stays = 'function stays() { return 0; }';
    const input = await compareFiles(
      { 'a.js': lines(stays, fn('moved', 4)), 'b.js': lines('function b() { return 0; }') },
      { 'a.js': lines(stays), 'b.js': lines('function b() { return 0; }', fn('moved', 4)) },
    );

    expect(input.changes.changedEntities.map(({ changeKind }) => changeKind).sort()).toEqual([
      'added',
      'deleted',
    ]);
    expect(score(input).factors.ADDED_COMPLEXITY).toEqual([0, 0]);
  });
});

import type { Entity } from '@cs/contracts';
import { describe, expect, it } from 'vitest';
import type { ImpactInput } from '../../src/index.ts';
import { compareFiles, lines } from '../change/helpers.ts';
import { analyze, BASE, HEAD, linked } from './helpers.ts';

// F07 T8: the combined list of affected entities (AC19). Every expected entry is worked out by hand
// from the sample or the links of its test.

/** Replaces fields of the entities of a revision, by the names in the links. */
function withFields(
  input: ImpactInput,
  side: 'base' | 'head',
  fields: Record<string, Partial<Entity>>,
): ImpactInput {
  const { index } = input[side];
  const entities = index.entities.map((entity) => ({ ...entity, ...fields[entity.name] }));
  return { ...input, [side]: { ...input[side], index: { ...index, entities } } };
}

const near = { distance: 1, inferred: false };

describe('the combined list of real code', { timeout: 60_000 }, () => {
  it('has one entry for each entity, with both sides where they exist (AC19)', async () => {
    const calling = (name: string, called: string, from: string) =>
      lines(
        `import { ${called} } from '${from}';`,
        `export function ${name}() { return ${called}(); }`,
      );
    const page = calling('page', 'core', '../core.js');
    const { base, head, ...rest } = await compareFiles(
      {
        'core.js': 'export function core() { return 1; }\n',
        'a.js': calling('a', 'b', './b.js'),
        'b.js': calling('b', 'core', './core.js'),
        'dropped.js': calling('dropped', 'core', './core.js'),
        'gone.js': calling('gone', 'core', './core.js'),
        'near.js': calling('near', 'core', './core.js'),
        'old/page.js': page,
      },
      {
        'core.js': lines(
          'export function core() { return 2; }',
          'function fresh() { return core(); }',
        ),
        // `core` is now three links away: near -> a -> b -> core.
        'near.js': calling('near', 'a', './a.js'),
        'dropped.js': 'export function dropped() { return 0; }\n',
        'gone.js': null,
        'old/page.js': null,
        'new/page.js': page,
      },
    );
    const { affected } = analyze({ base, head, ...rest });

    const key = (path: string, name: string) => `.|${path}|function|${name}`;
    const inBase = (path: string, name: string) => `${base.index.commitSha}:${key(path, name)}`;
    const inHead = (path: string, name: string) => `${head.index.commitSha}:${key(path, name)}`;
    const both = (name: string) => ({
      key: key(`${name}.js`, name),
      layer: 'unclassified',
      baseId: inBase(`${name}.js`, name),
      headId: inHead(`${name}.js`, name),
    });
    const second = { distance: 2, inferred: false };
    expect(affected).toEqual([
      { ...both('a'), base: second, head: second, direct: false },
      { ...both('b'), base: near, head: near, direct: true },
      {
        key: key('core.js', 'fresh'),
        layer: 'unclassified',
        headId: inHead('core.js', 'fresh'),
        head: near,
        direct: true,
      },
      { ...both('dropped'), base: near, direct: true },
      {
        key: key('gone.js', 'gone'),
        layer: 'unclassified',
        baseId: inBase('gone.js', 'gone'),
        base: near,
        direct: true,
      },
      { ...both('near'), base: near, head: { distance: 3, inferred: false }, direct: true },
      {
        key: key('new/page.js', 'page'),
        layer: 'unclassified',
        baseId: inBase('old/page.js', 'page'),
        headId: inHead('new/page.js', 'page'),
        base: near,
        head: near,
        direct: true,
      },
    ]);
  });
});

describe('the combined list of hand-written graphs', () => {
  it('is grouped by layer in the order of the schema, then sorted by key (AC19)', () => {
    const links = ['a -> s', 'b -> s', 'c -> s', 'd -> s', 'e -> s'];
    const layers = {
      a: { layer: 'unclassified' },
      b: { layer: 'shared' },
      c: { layer: 'server' },
      d: { layer: 'client' },
      e: { layer: 'client' },
    } as const;
    // `b` is in another layer in base. The one in head counts.
    const input = withFields(
      withFields(linked(links, ['s']), 'base', { ...layers, b: { layer: 'client' } }),
      'head',
      layers,
    );

    expect(analyze(input).affected.map(({ layer, key }) => `${layer} ${key}`)).toEqual([
      'client d',
      'client e',
      'server c',
      'shared b',
      'unclassified a',
    ]);
  });

  it('keeps two entities apart that share a key, sorted by their IDs', () => {
    // Base has two functions `f`. The first is deleted, so the second takes over its key in head.
    const place = { path: 'f.js', qualifiedName: 'f' };
    const input = withFields(
      withFields(linked(['f -> s', 'f#2 -> s'], ['s'], ['f -> s']), 'base', {
        f: { ...place, contentHash: 'first' },
        'f#2': { ...place, contentHash: 'second' },
      }),
      'head',
      { f: { ...place, contentHash: 'second' } },
    );

    expect(analyze(input).affected).toEqual([
      { key: 'f', layer: 'server', baseId: `${BASE}:f`, base: near, direct: true },
      {
        key: 'f',
        layer: 'server',
        baseId: `${BASE}:f#2`,
        headId: `${HEAD}:f`,
        base: near,
        head: near,
        direct: true,
      },
    ]);
  });

  it('sorts two that share a key by the base ID before the head ID', () => {
    // The first `f` of base is `f#2` in head, and the second is deleted. By head ID alone, the
    // deleted one, which has none, would come first.
    const place = { path: 'f.js', qualifiedName: 'f' };
    const input = withFields(
      withFields(linked(['f -> s', 'f#2 -> s'], ['s'], ['f#2 -> s']), 'base', {
        f: { ...place, contentHash: 'first' },
        'f#2': { ...place, contentHash: 'second' },
      }),
      'head',
      { 'f#2': { ...place, contentHash: 'first' } },
    );

    expect(analyze(input).affected).toMatchObject([
      { key: 'f#2', baseId: `${BASE}:f`, headId: `${HEAD}:f#2` },
      { key: 'f#2', baseId: `${BASE}:f#2` },
    ]);
  });

  it('shows an inferred impact, and none in the revision where a limit left it out', () => {
    const links = ['a -> s', 'b -> a'];
    const input = linked([...links, 'user ~> s'], ['s'], [...links, 'user -> b']);
    const { affected } = analyze(input, { maxDepth: 2 });

    expect(affected.find(({ key }) => key === 'user')).toEqual({
      key: 'user',
      layer: 'server',
      baseId: `${BASE}:user`,
      headId: `${HEAD}:user`,
      base: { distance: 1, inferred: true },
      direct: true,
    });
  });
});

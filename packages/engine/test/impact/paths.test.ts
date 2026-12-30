import { describe, expect, it } from 'vitest';
import { compareFiles, lines } from '../change/helpers.ts';
import { analyze, linked, rowsIn } from './helpers.ts';

// F07 T4: which path is shown, the nearest causes, and changed entities that are impacts too (AC5,
// AC10, AC11, AC12). Every expected row is worked out by hand from the links of its test.

/** The rows of links that are the same in both revisions. */
function rows(links: string[], changed: string[]) {
  const { impacts } = analyze(linked(links, changed));
  const base = rowsIn('base', impacts);
  expect(rowsIn('head', impacts)).toEqual(base);
  return base;
}

describe('changed entities that are impacts', { timeout: 60_000 }, () => {
  it('keeps the base path of a caller that is deleted with its function (AC5)', async () => {
    const { impacts } = analyze(
      await compareFiles(
        {
          'a.js': lines(
            "import { gone } from './b.js';",
            'export function caller() {',
            '  gone();',
            '}',
          ),
          'b.js': lines('export function gone() {}'),
        },
        { 'a.js': null, 'b.js': null },
      ),
    );

    expect(rowsIn('base', impacts)).toEqual([
      // By ID: `file` comes before `function`.
      'file a.js -> file b.js (file b.js)',
      'a.js:caller -> b.js:gone (b.js:gone)',
    ]);
    expect(rowsIn('head', impacts)).toEqual([]);
    expect(impacts[1]).toMatchObject({
      distance: 1,
      evidencePath: { steps: [{ type: 'CALLS', evidence: [{ startLine: 3, startColumn: 3 }] }] },
    });
  });

  it('never makes an entity an impact of itself (AC10)', async () => {
    const source = (value: number) => ({
      'c.js': lines(
        `export function self(n) { return n ? self(n - 1) : ${value}; }`,
        `export function one() { two(); return ${value}; }`,
        'export function two() { three(); }',
        'export function three() { one(); }',
      ),
    });
    const { impacts } = analyze(await compareFiles(source(1), source(2)));

    for (const revision of ['base', 'head'] as const) {
      expect(rowsIn(revision, impacts)).toEqual([
        'c.js:three -> c.js:one (c.js:one)',
        'c.js:two -> c.js:three -> c.js:one (c.js:one)',
      ]);
    }
  });

  it('makes two changed functions that call each other impacts of the other only (AC10)', async () => {
    const source = (value: number) => ({
      'm.js': lines(
        `export function ping() { pong(); return ${value}; }`,
        `export function pong() { ping(); return ${value}; }`,
      ),
    });
    const { impacts } = analyze(await compareFiles(source(1), source(2)));

    for (const revision of ['base', 'head'] as const) {
      expect(rowsIn(revision, impacts)).toEqual([
        'm.js:ping -> m.js:pong (m.js:pong)',
        'm.js:pong -> m.js:ping (m.js:ping)',
      ]);
    }
  });

  it('looks past the entity itself for the nearest other change', () => {
    // `first` is reached from itself at distance 2, and from `second` at distance 3.
    expect(
      rows(['first -> a', 'a -> first', 'a -> b', 'b -> second'], ['first', 'second']),
    ).toEqual(['a -> first (first)', 'b -> second (second)', 'first -> a -> b -> second (second)']);
  });
});

describe('the nearest causes (AC11)', { timeout: 60_000 }, () => {
  const links = [
    'user -> left',
    'left -> near2',
    'user -> right',
    'right -> near1',
    'right -> mid',
    'mid -> far',
  ];
  const changed = ['near2', 'far', 'near1'];

  it('holds every changed entity at the distance of the impact, and none that is farther', () => {
    expect(rows(links, changed)).toEqual([
      'left -> near2 (near2)',
      'mid -> far (far)',
      'right -> near1 (near1)',
      'user -> left -> near2 (near1, near2)',
    ]);
  });

  it('does not depend on the order of the input', () => {
    const other = analyze(linked(links.toReversed(), changed.toReversed()));

    expect(JSON.stringify(other)).toBe(JSON.stringify(analyze(linked(links, changed))));
  });

  it('keeps two changes apart that share a key', async () => {
    // F06 pairs `return 3` by its hash, then the first `f` of base with the second of head. The
    // second of base is deleted, so both changes have the key `use.f#2`.
    const block = (value: number) =>
      `  if (kind === ${value}) { function f() { return ${value}; } f(); }`;
    const source = (...values: number[]) => ({
      'k.js': lines('export function use(kind) {', ...values.map(block), '}'),
    });
    const input = await compareFiles(source(1, 2, 3), source(3, 9));
    const shared = input.changes.changedEntities.filter(({ key }) => key.endsWith('use.f#2'));
    const { impacts } = analyze(input);

    expect(shared.map(({ changeKind }) => changeKind).sort()).toEqual(['deleted', 'modified']);
    expect(rowsIn('base', impacts)).toEqual(['k.js:use -> k.js:use.f (k.js:use.f, k.js:use.f#2)']);
    expect(rowsIn('head', impacts)).toEqual(['k.js:use -> k.js:use.f#2 (k.js:use.f#2)']);
  });
});

describe('which path is shown (AC12)', () => {
  /** The last row: that of `user`, the farthest from the change. */
  const pathOfUser = (...links: string[]) => rows(links, ['s']).at(-1);

  it('takes the one with the fewest inferred links, wherever they are', () => {
    expect(pathOfUser('user ~> a', 'a -> s', 'user -> b', 'b -> s')).toBe('user -> b -> s (s)');
    expect(pathOfUser('user -> a', 'a ~> s', 'user -> b', 'b -> s')).toBe('user -> b -> s (s)');
  });

  it('then takes the smaller ID, starting next to the affected entity', () => {
    expect(pathOfUser('user -> b', 'b ~> s', 'user ~> a', 'a -> s')).toBe('user ~> a -> s (s)');
    expect(pathOfUser('user -> b', 'b -> c', 'c -> s', 'user -> a', 'a -> d', 'd -> s')).toBe(
      'user -> a -> d -> s (s)',
    );
    expect(pathOfUser('user -> m', 'm -> b', 'b -> s', 'm -> a', 'a -> s')).toBe(
      'user -> m -> a -> s (s)',
    );
  });

  it('takes a resolved link, then the first type, between the same two entities', () => {
    const typeOf = (...links: string[]) =>
      analyze(linked(links, ['s'])).impacts[0]?.evidencePath.steps.map((s) => [s.type, s.status]);

    expect(typeOf('user ~> s CALLS', 'user -> s REFERENCES')).toEqual([['REFERENCES', 'resolved']]);
    expect(typeOf('user -> s REFERENCES', 'user -> s CALLS')).toEqual([['CALLS', 'resolved']]);
  });

  it('keeps a shorter path with an inferred link before a longer resolved one', () => {
    expect(rows(['user ~> s', 'user -> a', 'a -> s'], ['s'])).toEqual([
      'a -> s (s)',
      'user ~> s (s)',
    ]);
  });
});

/** Numbers from 0 to 1 that are the same in every run (mulberry32). */
function randomFrom(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Link {
  from: string;
  to: string;
  type: string;
  inferred: boolean;
}

/** Every way from an entity to another changed one that passes nothing twice (spec, "Impacts"). */
function waysFrom(name: string, links: readonly Link[], changed: readonly string[]): Link[][] {
  const found: Link[][] = [];
  const extend = (way: Link[], at: string) => {
    for (const link of links) {
      if (link.from !== at || link.from.startsWith('test')) continue;
      if (link.to === name || way.some((held) => held.to === link.to)) continue;
      const longer = [...way, link];
      if (changed.includes(link.to)) found.push(longer);
      extend(longer, link.to);
    }
  };
  extend([], name);
  return found;
}

/** The spec's order of two ways: length, inferred links, IDs from the affected entity on, types. */
function compareWays(a: Link[], b: Link[]): number {
  const inferred = (way: Link[]) => way.filter((link) => link.inferred).length;
  const first = a.length - b.length || inferred(a) - inferred(b);
  if (first !== 0) return first;
  const ids = (way: Link[]) => way.map((link) => link.to).join();
  if (ids(a) !== ids(b)) return ids(a) < ids(b) ? -1 : 1;
  const types = (way: Link[]) => way.map((link) => link.type).join();
  return types(a) < types(b) ? -1 : 1;
}

it('agrees with a search of all paths on 2,000 random graphs', () => {
  const random = randomFrom(7);
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)] as T;
  let impactCount = 0;
  let changedCount = 0;

  for (let round = 0; round < 2000; round += 1) {
    const size = 3 + Math.floor(random() * 6);
    const names = [...'abcdefgh'].slice(0, size).map((n) => (random() < 0.1 ? `test-${n}` : n));
    const links = new Map<string, Link>();
    for (let i = Math.floor(random() * size * 2.5); i >= 0; i -= 1) {
      const link = {
        from: pick(names),
        to: pick(names),
        type: pick(['CALLS', 'REFERENCES']),
        inferred: random() < 0.35,
      };
      // An index has one link for each source, target and type.
      links.set([link.from, link.to, link.type].join(), link);
    }
    const all = [...links.values()];
    const changed = names.filter(() => random() < 0.3);

    const expected = names
      .flatMap((name) => {
        const ways = waysFrom(name, all, changed).sort(compareWays);
        const [best] = ways;
        if (!best) return [];
        const nearest = ways.filter((way) => way.length === best.length);
        const causes = [...new Set(nearest.map((way) => way.at(-1)?.to ?? ''))].sort();
        return [{ name, distance: best.length, causes, best }];
      })
      .sort((a, b) => a.distance - b.distance || (a.name < b.name ? -1 : 1));

    const text = all.map((l) => `${l.from} ${l.inferred ? '~>' : '->'} ${l.to} ${l.type}`);
    const { impacts } = analyze(linked(text, changed));
    const name = (id: string) => id.slice(41);
    const found = impacts
      .filter(({ revision }) => revision === 'base')
      .map(({ entityId, distance, causedBy, evidencePath }) => ({
        name: name(entityId),
        distance,
        causes: causedBy.map(name),
        best: evidencePath.steps.toReversed().map((step) => ({
          from: name(step.sourceId),
          to: name(step.targetId),
          type: step.type,
          inferred: step.status === 'inferred',
        })),
      }));

    expect(found, `round ${round}: ${text.join('; ')} | ${changed}`).toEqual(expected);
    impactCount += expected.length;
    changedCount += expected.filter((each) => changed.includes(each.name)).length;
  }

  // The graphs hold enough of what is compared.
  expect(impactCount).toBeGreaterThan(2000);
  expect(changedCount).toBeGreaterThan(500);
});

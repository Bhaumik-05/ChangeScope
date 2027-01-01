import { describe, expect, it } from 'vitest';
import { file, resolve } from './helpers.ts';

// F04 AC19: links to and from functions assigned to a property of an object, as controllers often
// are. Every expected link and unresolved entry is worked out by hand.

const f = (path: string, ...lines: string[]) => file(path, `${lines.join('\n')}\n`);

async function found(files: ReturnType<typeof file>[], tests: string[] = []) {
  const { links, unresolved, output } = await resolve(files, ['.'], { tests });
  return {
    links: links.map((link) => link.replace(/ (?:call|new|reference|jsx) @ .*$/s, '')),
    unresolved,
    external: output.externalCallCount,
  };
}

const other = f('o.js', 'export function other() {}');
const importOther = "import { other } from './o';";

describe('a function assigned to a property of an object', () => {
  it.each([
    ['m.js', 'const C = {};', 'export default C;', "import C from './m';"],
    ['m.js', 'const C = {};', 'export { C };', "import { C } from './m';"],
    ['m.js', 'export const C = {};', '', "import * as m from './m'; const { C } = m;"],
    ['m.js', 'const C = {};', 'module.exports = C;', "const C = require('./m');"],
    ['m.js', 'const C = {};', 'exports.C = C;', "const { C } = require('./m');"],
    ['m.js', 'var C = {};', 'module.exports = C;', "const C = require('./m');"],
    ['m.ts', 'const C: Record<string, H> = {};', 'export default C;', "import C from './m';"],
    ['m.ts', 'const C = {} as Handlers;', 'export default C;', "import C from './m';"],
  ])('is linked in %s with `%s` `%s`', async (path, object, exported, taken) => {
    const { links, unresolved, external } = await found([
      other,
      f(path, importOther, object, 'C.list = async function () { other(); };', exported),
      f('u.js', taken, 'function call() { C.list(); }', 'function pass(r) { keep(C.list); }'),
    ]);

    expect(links).toEqual([
      `CALLS ${path}|method|C.list -> o.js|function|other`,
      `CALLS u.js|function|call -> ${path}|method|C.list`,
      `REFERENCES u.js|function|pass -> ${path}|method|C.list`,
    ]);
    expect(unresolved).toEqual([]);
    // `keep()`.
    expect(external).toBe(1);
  });

  it('is linked when it is taken out of the object', async () => {
    const { links, unresolved } = await found([
      f('m.js', 'const C = {};', 'C.list = () => 1;', 'module.exports = C;'),
      f('a.js', "const { list } = require('./m');", 'function a() { list(); }'),
      f('b.js', "const C = require('./m');", 'const { list } = C;', 'function b() { list(); }'),
    ]);

    expect(links).toEqual([
      'CALLS a.js|function|a -> m.js|method|C.list',
      'CALLS b.js|function|b -> m.js|method|C.list',
      // As for a function that is written in the object.
      'REFERENCES b.js|variable|list -> m.js|variable|C',
    ]);
    expect(unresolved).toEqual([]);
  });

  it('is linked from the others of its object, and is no use of itself', async () => {
    const { links } = await found([
      f('m.js', 'const C = {};', 'C.a = () => C.b();', 'C.b = () => 1;'),
    ]);

    expect(links).toEqual(['CALLS m.js|method|C.a -> m.js|method|C.b']);
  });

  it('is rendered as a component of the object', async () => {
    const { links } = await found([
      f(
        'm.jsx',
        'const Menu = {};',
        'Menu.Item = () => <li />;',
        'export function Page() { return <Menu.Item />; }',
      ),
    ]);

    expect(links).toEqual(['RENDERS m.jsx|component|Page -> m.jsx|method|Menu.Item']);
  });

  it('is a candidate of a call on an unknown value', async () => {
    const { links, unresolved } = await found([
      f('m.js', 'const C = {};', 'C.list = () => 1;'),
      f('u.js', 'function go(x) { x.list(); }'),
    ]);

    expect(links).toEqual([]);
    expect(unresolved).toEqual([
      'unknown-receiver | u.js|function|go @ 1:x.list() | m.js|method|C.list',
    ]);
  });
});

const use = f('u.js', "const C = require('./m');", 'function go() { C.list(); }');
const fn = 'C.list = function () {};';

describe('a property that is set more than once', () => {
  it.each([
    ['the last function', ['const C = {};', fn, fn], 'm.js|method|C.list#2'],
    ['a function named later', ['const C = {};', fn, 'C.list = later;'], 'm.js|function|later'],
    ['a function named only', ['const C = {};', 'C.list = later;'], 'm.js|function|later'],
    ['in place of the one written', ['const C = { list() {} };', fn], 'm.js|method|C.list#2'],
  ])('leads to %s', async (_, lines, target) => {
    const { links, unresolved } = await found([
      f('m.js', ...lines, 'function later() {}', 'module.exports = C;'),
      use,
    ]);

    expect(links.filter((link) => link.includes('u.js'))).toEqual([
      `CALLS u.js|function|go -> ${target}`,
    ]);
    expect(unresolved).toEqual([]);
  });

  const first = 'm.js|method|C.list';
  const late = 'm.js|function|later';
  it.each([
    ['in a block', 'if (x) { C.list = later; }', [late, first]],
    ['in a function', 'function init() { C.list = later; }', [late, first]],
    ['by its name in brackets', "if (x) C['list'] = later;", [late, first]],
    ['to what has no entity', 'if (x) C.list = make();', [first]],
  ])('is ambiguous when it is also set %s', async (_, again, candidates) => {
    const { links, unresolved } = await found([
      f('m.js', 'const C = {};', fn, again, 'function later() {}', 'module.exports = C;'),
      use,
    ]);

    expect(links.filter((link) => link.startsWith('CALLS u.js'))).toEqual([]);
    expect(unresolved).toEqual([
      ['ambiguous', 'u.js|function|go @ 2:C.list()', ...candidates].join(' | '),
    ]);
  });

  it('is ambiguous when another file sets it, but for a test only in tests', async () => {
    const object = f('m.js', 'const C = {};', fn, 'module.exports = C;');
    const setter = (path: string) =>
      f(path, "const C = require('./m');", 'C.list = function () {};', 'C.list();');
    const inSource = await found([object, setter('p.js'), use]);
    const inTest = await found([object, setter('p.test.js'), use], ['p.test.js']);

    expect(inSource.links.filter((link) => link.startsWith('CALLS'))).toEqual([]);
    expect(inSource.unresolved).toEqual([
      `ambiguous | p.js|file|p.js @ 3:C.list() | ${first}`,
      `ambiguous | u.js|function|go @ 2:C.list() | ${first}`,
    ]);
    expect(inTest.links.filter((link) => link.startsWith('CALLS'))).toEqual([
      `CALLS u.js|function|go -> ${first}`,
    ]);
    expect(inTest.unresolved).toEqual([
      `ambiguous | p.test.js|file|p.test.js @ 3:C.list() | ${first}`,
    ]);
  });

  it('has no link when what it is set to last is not known', async () => {
    const { links, unresolved } = await found([
      f('m.js', 'const C = {};', fn, 'C.list = make();', 'module.exports = C;'),
      use,
    ]);

    expect(links.filter((link) => link.startsWith('CALLS u.js'))).toEqual([]);
    expect(unresolved).toEqual([`unknown-receiver | u.js|function|go @ 2:C.list() | ${first}`]);
  });

  it('has no link when the variable is given another object', async () => {
    const { links, unresolved } = await found([
      f('m.js', 'let C = {};', fn, 'C = make();', 'module.exports = C;'),
      use,
    ]);

    expect(links.filter((link) => link.startsWith('CALLS u.js'))).toEqual([]);
    expect(unresolved).toEqual([`unknown-receiver | u.js|function|go @ 2:C.list() | ${first}`]);
  });

  it('ends when two objects are set from each other', async () => {
    const { links } = await found([
      f('m.js', 'const A = {};', 'const B = {};', 'A.x = B.x;', 'B.x = A.x;', 'A.x();'),
    ]);

    expect(links.filter((link) => link.startsWith('CALLS'))).toEqual([]);
  });
});

describe('an object of the same name', () => {
  it('in another file or in a function is not taken for it', async () => {
    const { links } = await found([
      f('m.js', 'const C = {};', fn, 'function own(C) { C.list(); }'),
      f('n.js', 'const C = {};', 'function go() { C.list(); }'),
    ]);

    expect(links.filter((link) => link.includes('m.js|method|C.list'))).toEqual([]);
  });
});

import { describe, expect, it } from 'vitest';
import { file, resolve } from './helpers.ts';

// F04 T4: following exports and members ourselves (AC5, AC6). Every expected link and unresolved
// entry is worked out by hand from the sample.

const lines = (...text: string[]) => `${text.join('\n')}\n`;

/** `CALLS source -> target` for each link, without rule and evidence. */
const pairs = (links: string[]) =>
  links.map((link) => link.split(/ (?:call|new|reference|jsx|extends|lazy-import) @ /)[0]).sort();

describe('each use links to the declaration (AC5)', () => {
  it('follows a barrel, a renamed re-export and a namespace', async () => {
    const { links, unresolved } = await resolve([
      file('a.ts', 'export function fa() {}\n'),
      file('b.ts', 'export function fb() {}\n'),
      file('barrel.ts', lines("export * from './a';", "export { fb as bee } from './b';")),
      file(
        'u.ts',
        lines(
          "import { bee, fa } from './barrel';",
          "import * as ns from './barrel';",
          'fa(); bee(); ns.fa(); ns.bee();',
        ),
      ),
    ]);

    expect(pairs(links)).toEqual([
      'CALLS u.ts|file|u.ts -> a.ts|function|fa',
      'CALLS u.ts|file|u.ts -> a.ts|function|fa',
      'CALLS u.ts|file|u.ts -> b.ts|function|fb',
      'CALLS u.ts|file|u.ts -> b.ts|function|fb',
    ]);
    expect(unresolved).toEqual([]);
  });

  const commonjs = [
    file(
      'c.js',
      lines(
        'function createOrder() {}',
        'function other() {}',
        'module.exports = { createOrder, o: other, inline() {} };',
      ),
    ),
    file('x.js', lines('exports.go = function go() {};', 'module.exports.stop = () => {};')),
    file('re.js', "module.exports = require('./c');\n"),
    file('idx.js', "module.exports = { C: require('./c') };\n"),
    file('d.js', 'module.exports = (a) => {};\n'),
  ];

  it('follows CommonJS exports, both `module.exports = require` forms included', async () => {
    const { links, unresolved } = await resolve([
      ...commonjs,
      file(
        'u.js',
        lines(
          "const c = require('./c');",
          "const { createOrder } = require('./c');",
          "const x = require('./x');",
          "const re = require('./re');",
          "const i = require('./idx');",
          "const d = require('./d');",
          'c.createOrder(); c.o(); c.inline(); createOrder(); x.go(); x.stop();',
          "re.createOrder(); i.C.createOrder(); d(); require('./c').createOrder();",
        ),
      ),
    ]);

    const from = 'CALLS u.js|file|u.js ->';
    expect(pairs(links)).toEqual(
      [
        ...Array(5).fill(`${from} c.js|function|createOrder`),
        `${from} c.js|function|other`,
        `${from} c.js|function|inline`,
        `${from} x.js|function|go`,
        `${from} x.js|function|stop`,
        `${from} d.js|function|default`,
      ].sort(),
    );
    expect(unresolved).toEqual([]);
  });

  it('follows `require` in a TypeScript file', async () => {
    const { links } = await resolve([
      ...commonjs,
      file('u.ts', lines("const c = require('./c');", 'c.createOrder();')),
    ]);

    expect(pairs(links)).toEqual(['CALLS u.ts|file|u.ts -> c.js|function|createOrder']);
  });

  it('follows a default object, an instance and an unnamed function', async () => {
    const { links } = await resolve([
      file(
        'h.ts',
        lines('function createOrder() {}', 'export default { createOrder, list() {} };'),
      ),
      file('s.ts', lines('class S { create() {} }', 'export default new S();')),
      file('n.ts', 'export default function () {}\n'),
      file(
        'u.ts',
        lines(
          "import h from './h';",
          "import n from './n';",
          "import s from './s';",
          'h.createOrder(); h.list(); s.create(); n();',
        ),
      ),
    ]);

    const from = 'CALLS u.ts|file|u.ts ->';
    expect(pairs(links)).toEqual(
      [
        // `new S()` where it is written.
        'CALLS s.ts|file|s.ts -> s.ts|class|S',
        `${from} h.ts|function|createOrder`,
        `${from} h.ts|method|default.list`,
        `${from} s.ts|method|S.create`,
        `${from} n.ts|function|default`,
      ].sort(),
    );
  });

  it('follows `new` and `extends` through `require` in TypeScript, inherited members included', async () => {
    const { links } = await resolve([
      file('base.js', lines('class Base { create() {} ping() {} }', 'module.exports = Base;')),
      file(
        'sub.ts',
        lines(
          "const Base = require('./base');",
          'class D extends Base { own() { this.create(); super.ping(); } }',
          'function f() {}',
          'module.exports = { f, inst: new D() };',
        ),
      ),
      file(
        'u.ts',
        lines(
          "const sub = require('./sub');",
          "const Base = require('./base');",
          'const b = new Base();',
          'sub.f(); sub.inst.own(); sub.inst.create(); b.ping();',
        ),
      ),
    ]);

    const from = 'CALLS u.ts|file|u.ts ->';
    expect(pairs(links)).toEqual(
      [
        'REFERENCES sub.ts|class|D -> base.js|class|Base',
        'CALLS sub.ts|method|D.own -> base.js|method|Base.create',
        'CALLS sub.ts|method|D.own -> base.js|method|Base.ping',
        'CALLS sub.ts|file|sub.ts -> sub.ts|class|D',
        `${from} base.js|class|Base`,
        `${from} base.js|method|Base.create`,
        `${from} base.js|method|Base.ping`,
        `${from} sub.ts|function|f`,
        `${from} sub.ts|method|D.own`,
      ].sort(),
    );
  });

  it('follows a default export wrapped by `memo`, for a lazy import too', async () => {
    const { links } = await resolve([
      file(
        'page.tsx',
        lines(
          "import { memo } from 'react';",
          'function Page() { return <p />; }',
          'export default memo(Page);',
        ),
      ),
      file(
        'u.tsx',
        lines("import { lazy } from 'react';", "const P = lazy(() => import('./page'));"),
      ),
    ]);

    expect(pairs(links)).toEqual(['REFERENCES u.tsx|function|P -> page.tsx|component|Page']);
  });

  it('ends a cycle of re-exports', async () => {
    const { links, unresolved } = await resolve([
      file('p.ts', lines("export * from './q';", 'export function p() {}')),
      file('q.ts', "export * from './p';\n"),
      file('u.ts', lines("import { gone, p } from './q';", 'p();')),
    ]);

    expect(pairs(links)).toEqual(['CALLS u.ts|file|u.ts -> p.ts|function|p']);
    expect(unresolved).toEqual([
      "unknown-export | u.ts|file|u.ts @ 1:import { gone, p } from './q'",
    ]);
  });

  it('links neither of two `export *` with one name, and reports it at the import', async () => {
    const { links, unresolved } = await resolve([
      file('a.ts', 'export function f() {}\n'),
      file('b.ts', 'export function f() {}\n'),
      file('barrel.ts', lines("export * from './a';", "export * from './b';")),
      file('u.ts', lines("import { f } from './barrel';", 'f();')),
    ]);

    expect(links).toEqual([]);
    expect(unresolved).toEqual([
      "ambiguous | u.ts|file|u.ts @ 1:import { f } from './barrel' | a.ts|function|f | b.ts|function|f",
    ]);
  });
});

describe('a name that the module does not export (AC6)', () => {
  it('is reported once, with no link to the export of that name elsewhere', async () => {
    const { links, unresolved } = await resolve([
      file('a.ts', 'export function ok() {}\n'),
      file('other.ts', 'export function nope() {}\n'),
      file('u.ts', lines("import { nope } from './a';", 'nope(); nope();')),
    ]);

    expect(links).toEqual([]);
    expect(unresolved).toEqual(["unknown-export | u.ts|file|u.ts @ 1:import { nope } from './a'"]);
  });

  it('is not reported for a value that cannot be looked into', async () => {
    const { unresolved } = await resolve(
      [
        file('m.js', lines("const db = require('mongoose');", "module.exports = db.model('x');")),
        file('star.ts', "export * from 'some-package';\n"),
        file('u.js', lines("const { find } = require('./m');", "import { any } from './star';")),
      ],
      ['.'],
      { configs: { 'package.json': '{"dependencies":{"mongoose":"8","some-package":"1"}}' } },
    );

    expect(unresolved).toEqual([]);
  });
});

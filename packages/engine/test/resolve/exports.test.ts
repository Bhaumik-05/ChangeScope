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

describe('an export list naming what was declared or imported earlier (AC5)', () => {
  /** How `lib.ts` comes by `f`, and the file and qualified name of the function it is. */
  const origins = [
    ['declared', 'function f() {}', 'lib.ts|function|f'],
    ['imported by name', "import { f } from './a';", 'a.ts|function|f'],
    ['imported as default', "import f from './d';", 'd.ts|function|d'],
    ['imported and renamed', "import { g as f } from './a';", 'a.ts|function|g'],
    [
      'taken from a namespace import',
      "import * as ns from './a'; const f = ns.f;",
      'lib.ts|variable|f',
    ],
  ] as const;
  /** How `lib.ts` exports `f`, and how a file imports it as `x`. */
  const styles = [
    ['export { f };', '{ f as x }'],
    ['export { f as h };', '{ h as x }'],
    ['export { f as default };', 'x'],
    ['export default f;', 'x'],
  ] as const;
  /** The files between `lib.ts` and the user. */
  const routes = [
    ['directly', undefined],
    ['through `export … from`', (name: string) => `export { ${name} as p } from './lib';`],
    [
      'through an import and a list',
      (name: string) => `import { ${name} as q } from './lib';\nexport { q as p };`,
    ],
  ] as const;

  const cases = origins.flatMap(([origin, declare, target]) =>
    styles.flatMap(([statement, clause]) =>
      routes.map(([route, between]) => ({
        title: `${origin}, \`${statement}\`, ${route}`,
        declare,
        statement,
        clause,
        between,
        target,
      })),
    ),
  );

  it.each(cases)('links a name $title', async ({ declare, statement, clause, between, target }) => {
    const name = statement.includes('default')
      ? 'default'
      : statement.includes(' as h')
        ? 'h'
        : 'f';
    const { links, unresolved } = await resolve([
      file('a.ts', 'export function f() {}\nexport function g() {}\n'),
      file('d.ts', 'export default function d() {}\n'),
      file('lib.ts', lines(declare, statement)),
      ...(between ? [file('mid.ts', `${between(name)}\n`)] : []),
      file(
        'u.ts',
        lines(
          `import ${between ? '{ p as x }' : clause} from './${between ? 'mid' : 'lib'}';`,
          'x();',
        ),
      ),
    ]);

    expect(pairs(links).filter((link) => link?.startsWith('CALLS u.ts'))).toEqual([
      `CALLS u.ts|file|u.ts -> ${target}`,
    ]);
    expect(unresolved).toEqual([]);
  });

  it('links classes, values, types and objects, and through `export *` and `require`', async () => {
    const { links, unresolved } = await resolve([
      file(
        'lib.ts',
        lines(
          'class C { static make() {} m() {} }',
          'const v = 1;',
          'interface I { a: string }',
          'type T = I;',
          'const o = { run() {} };',
          'export { C, v, o };',
          'export type { I, T as U };',
        ),
      ),
      file('star.ts', "export * from './lib';\n"),
      file(
        'u.ts',
        lines(
          "import { C, v, o, I, U } from './star';",
          "const lib = require('./lib');",
          'export function go(i: I, u: U) { new C(); C.make(); v; o.run(); lib.C.make(); lib.v; }',
        ),
      ),
    ]);

    const from = 'u.ts|function|go ->';
    expect(pairs(links).filter((link) => link?.includes('u.ts|function|go'))).toEqual(
      [
        `CALLS ${from} lib.ts|class|C`,
        `CALLS ${from} lib.ts|method|C.make`,
        `CALLS ${from} lib.ts|method|C.make`,
        `CALLS ${from} lib.ts|method|o.run`,
        `REFERENCES ${from} lib.ts|variable|v`,
        `REFERENCES ${from} lib.ts|variable|v`,
        `REFERENCES ${from} lib.ts|interface|I`,
        `REFERENCES ${from} lib.ts|type|T`,
      ].sort(),
    );
    expect(unresolved).toEqual([]);
  });
});

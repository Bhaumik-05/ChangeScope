import { describe, expect, it } from 'vitest';
import { file, resolve } from './helpers.ts';

// F04: what verification found. Every expected link and unresolved entry is worked out by hand.

const f = (path: string, ...lines: string[]) => file(path, `${lines.join('\n')}\n`);

/** `TYPE source -> target` for each link that is not an `IMPORTS`. */
const pairs = (links: string[]) =>
  links.map((link) => link.replace(/ (?:call|new|reference|jsx|hook|extends) @ .*$/s, ''));

/** The links of `u`, the reports and the external count. */
async function found(...files: ReturnType<typeof file>[]) {
  const { links, unresolved, output } = await resolve(files, ['.'], {
    configs: { 'package.json': '{"dependencies":{"mongoose":"8","redux":"5"}}' },
  });
  return {
    links: pairs(links).filter((link) => / u\.[jt]sx?\|/.test(link)),
    unresolved,
    external: output.externalCallCount,
  };
}

describe('two `export *` with one name, passed on by name', () => {
  const clash = [
    f('a.js', 'export class Store { get() {} }'),
    f('b.js', 'export class Store { get() {} }'),
    f('all.js', "export * from './a';", "export * from './b';"),
  ];

  it.each([
    ['`export … from`', ["export { Store } from './all';"]],
    ['an import and a list', ["import { Store } from './all';", 'export { Store };']],
  ])('links neither through %s', async (_, index) => {
    const { links } = await found(
      ...clash,
      f('index.js', ...index),
      f(
        'u.js',
        "import { Store } from './index';",
        'export function run() { const s = new Store(); s.get(); Store.make(); }',
        'export class Mine extends Store { own() { this.get(); super.get(); } }',
      ),
    );

    expect(links).toEqual([]);
  });
});

describe('a rest or array element of a required module', () => {
  const m = f(
    'm.js',
    'exports.a = function a() {};',
    'exports.format = function format() {};',
    'exports.rest = function rest() {};',
    'exports.first = function first() {};',
  );

  it('is not the export that happens to have its name', async () => {
    const { links } = await found(
      m,
      f(
        'u.js',
        "const { a, ...rest } = require('./m');",
        "const [first] = require('./m');",
        'export function run() { rest(); first(); }',
      ),
    );

    expect(links.filter((link) => /\|function\|(rest|first|a)$/.test(link))).toEqual([]);
  });

  it('leaves a member of the rest to the export that it names', async () => {
    const { links, external } = await found(
      m,
      f(
        'u.js',
        "const { a, ...rest } = require('./m');",
        'export function run() { rest.format(); }',
      ),
    );

    expect(links).toEqual(['CALLS u.js|function|run -> m.js|function|format']);
    expect(external).toBe(0);
  });
});

describe('a value that can be either of two things', () => {
  const classes = f('c.js', 'export class A { send() {} }', 'export class B { send() {} }');
  const objects = f(
    's.js',
    'export const real = { send() {} };',
    'export const mock = { send() {} };',
  );

  it.each([
    ['a ternary of objects', ['const api = x ? real : mock; api.send();'], 'api'],
    [
      'either of two objects',
      ['const api = x || mock; const other = x ? api : real; other.send();'],
      'other',
    ],
    ['a `let` set again', ['let t = new A(); if (x) t = new B(); t.send();'], 't'],
    [
      'a `var` declared twice',
      ['if (x) { var t = new A(); } else { var t = new B(); } t.send();'],
      't',
    ],
    ['an object set again', ['let api = real; if (x) api = mock; api.send();'], 'api'],
  ])('is ambiguous for %s, with no link to either', async (_, body, name) => {
    const { links, unresolved, external } = await found(
      classes,
      objects,
      f(
        'u.js',
        "import { A, B } from './c';",
        "import { real, mock } from './s';",
        `export function run(x) { ${body.join(' ')} }`,
      ),
    );

    expect(links.filter((link) => /-> \S+\|method\|/.test(link))).toEqual([]);
    expect(unresolved.map((u) => u.split(' | ')[0])).toEqual(['ambiguous']);
    expect(unresolved[0]).toContain(`${name}.send()`);
    expect(unresolved[0]?.split(' | ')).toHaveLength(4);
    expect(external).toBe(0);
  });

  it('is ambiguous for a field or a module variable set again elsewhere', async () => {
    const { links, unresolved } = await found(
      classes,
      f(
        'u.js',
        "import { A, B } from './c';",
        'let store = new A();',
        'export function init() { store = new B(); }',
        'export function read() { store.send(); }',
        'export class N { client = new A(); use() { this.client = new B(); } run() { this.client.send(); } }',
      ),
    );

    expect(links.filter((link) => /-> \S+\|method\|/.test(link))).toEqual([]);
    expect(unresolved.map((u) => u.split(' | ').slice(2))).toEqual([
      ['c.js|method|A.send', 'c.js|method|B.send'],
      ['c.js|method|A.send', 'c.js|method|B.send'],
    ]);
  });

  it('still links a value that can only be of one type', async () => {
    const { links, unresolved } = await found(
      classes,
      f(
        'u.js',
        "import { A } from './c';",
        'export function run(x) { let t = null; t = new A(); if (x) t = new A(); t.send(); }',
      ),
    );

    expect(links).toContain('CALLS u.js|function|run -> c.js|method|A.send');
    expect(unresolved).toEqual([]);
  });
});

describe('`this` that is not the instance of the class around it', () => {
  it.each([
    ['a method of an object literal', 'make() { return { save() {}, run() { this.save(); } }; }'],
    ['a plain function', 'make(xs, o) { xs.forEach(function () { this.save(); }, o); }'],
    ['a function of an object literal', 'make() { return { run: function () { this.save(); } }; }'],
  ])('is not linked from %s', async (_, method) => {
    const { links } = await found(
      f('u.js', 'export class Repo {', '  save() {}', `  ${method}`, '}'),
    );

    expect(links.filter((link) => link.endsWith('|method|Repo.save'))).toEqual([]);
  });

  it('is still the class in a method, an arrow function and a field', async () => {
    const { links, unresolved } = await found(
      f(
        'u.js',
        'export class Repo {',
        '  save() {}',
        '  one() { [1].forEach(() => this.save()); }',
        '  two = () => this.save();',
        '  static { this.make(); }',
        '  static make() {}',
        '}',
      ),
    );

    const called = links.filter((link) => link.startsWith('CALLS'));
    expect(called.map((link) => link.split(' -> ')[1]).sort()).toEqual([
      'u.js|method|Repo.make',
      'u.js|method|Repo.save',
      'u.js|method|Repo.save',
    ]);
    expect(unresolved).toEqual([]);
  });
});

describe('`import()` without `await`', () => {
  const x = f('x.js', 'export function foo() {}');

  it.each([
    ['a binding', "const p = import('./x'); p.foo(); p.foo;"],
    ['the call itself', "import('./x').foo();"],
    ['a destructuring', "const { foo } = import('./x'); foo();"],
  ])('is a promise, not the module, for %s', async (_, body) => {
    const { links } = await found(x, f('u.js', `export function g() { ${body} }`));

    expect(links).toEqual([]);
  });

  it('is the module with `await`, in parentheses too', async () => {
    const { links } = await found(
      x,
      f(
        'u.js',
        "export async function g() { const m = await (import('./x')); m.foo(); }",
        "export async function h() { const { foo } = await import('./x'); foo(); }",
      ),
    );

    expect(links.sort()).toEqual([
      'CALLS u.js|function|g -> x.js|function|foo',
      'CALLS u.js|function|h -> x.js|function|foo',
    ]);
  });
});

describe('a member that a module taken whole does not have', () => {
  const at = (statement: string) => `u.ts|file|u.ts @ ${statement}`;

  it.each([
    ['a namespace import', "import * as a from './a';", "1:import * as a from './a'"],
    ['a `require`', "const a = require('./a');", "1:require('./a')"],
  ])('is unknown-export through %s, once, at the import', async (_, statement, range) => {
    const { links, unresolved, external } = await found(
      f('a.ts', 'export function f() {}'),
      f('u.ts', statement, 'a.f(); a.nope(); a.nope(); a.gone;'),
    );

    expect(links).toEqual(['CALLS u.ts|file|u.ts -> a.ts|function|f']);
    expect(unresolved).toEqual([`unknown-export | ${at(range)}`]);
    expect(external).toBe(0);
  });

  it.each([
    ['a namespace import', "import * as ns from './c';", "1:import * as ns from './c'"],
    ['a `require`', "const ns = require('./c');", "1:require('./c')"],
  ])('is ambiguous through %s, with no link', async (_, statement, range) => {
    const { links, unresolved } = await found(
      f('a.ts', 'export function f() {}'),
      f('b.ts', 'export function f() {}'),
      f('c.ts', "export * from './a';", "export * from './b';"),
      f('u.ts', statement, 'ns.f();'),
    );

    expect(links).toEqual([]);
    expect(unresolved).toEqual([`ambiguous | ${at(range)} | a.ts|function|f | b.ts|function|f`]);
  });

  it('is reported for a JSX tag and a type, and not for what a package can pass on', async () => {
    const { unresolved } = await found(
      f('a.ts', 'export function f() {}'),
      f('p.ts', "export * from 'redux';"),
      f(
        'u.tsx',
        "import * as ui from './a';",
        "import * as p from './p';",
        'export function V(x: ui.Missing) { p.compose(); return <ui.Gone />; }',
      ),
    );

    expect(unresolved).toEqual(["unknown-export | u.tsx|file|u.tsx @ 1:import * as ui from './a'"]);
  });
});

describe('what `module.exports` gets from a spread, or after it is assigned', () => {
  const a = f('a.js', 'exports.one = function one() {};');
  const called = 'CALLS u.js|function|run -> a.js|function|one';

  it.each([
    ['a spread `require`', ["module.exports = { ...require('./a') };"]],
    ['a spread binding', ["const a = require('./a');", 'module.exports = { ...a };']],
  ])('follows %s', async (_, index) => {
    for (const taking of ["const { one } = require('./i');", "import { one } from './i';"]) {
      const { links, unresolved } = await found(
        a,
        f('i.js', ...index),
        f('u.js', taking, 'export function run() { one(); }'),
      );

      expect(links).toEqual([called]);
      expect(unresolved).toEqual([]);
    }
  });

  const m = f(
    'm.js',
    'function a() {} function h() {}',
    'module.exports = a; module.exports.helper = h;',
  );

  it.each([
    ['a destructuring', "const { helper } = require('./m');", 'helper();'],
    ['a member', "const a = require('./m');", 'a.helper();'],
    ['an import', "import { helper } from './m';", 'helper();'],
  ])('follows a property added to it, through %s', async (_, taking, use) => {
    const { links, external } = await found(
      m,
      f('u.js', taking, `export function run() { ${use} }`),
    );

    expect(links).toEqual(['CALLS u.js|function|run -> m.js|function|h']);
    expect(external).toBe(0);
  });

  it('does not follow a property of what it was before', async () => {
    const { links } = await found(
      f(
        'm.js',
        'function a() {} function h() {}',
        'module.exports.helper = h; module.exports = a;',
      ),
      f('u.js', "const { helper } = require('./m');", 'export function run() { helper(); }'),
    );

    expect(links.filter((link) => link.endsWith('|function|h'))).toEqual([]);
  });
});

describe('a function destructured from an imported value', () => {
  const s = f('s.js', 'function getOrders() {}', 'export default { getOrders };');
  const called = 'CALLS u.js|function|run -> s.js|function|getOrders';

  it.each([
    ['a default object', "import api from './s';"],
    ['a namespace', "import * as api from './n';"],
  ])('is linked from %s, in a function and at the top level', async (_, statement) => {
    const n = f('n.js', "export { getOrders } from './t';");
    const t = f('t.js', 'export function getOrders() {}');
    const target = statement.includes('./n') ? called.replace('s.js', 't.js') : called;

    for (const body of [
      ['export function run() { const { getOrders } = api; getOrders(); }'],
      ['const { getOrders: load } = api;', 'export function run() { load(); }'],
    ]) {
      const { links, unresolved } = await found(s, n, t, f('u.js', statement, ...body));

      expect(links).toContain(target);
      expect(unresolved).toEqual([]);
    }
  });

  it('still reports the value itself, and a name that leads to nothing', async () => {
    const { unresolved } = await found(
      s,
      f(
        'u.js',
        "import api from './s';",
        'export function run(keep) { const { getOrders, gone } = api; keep(getOrders); }',
      ),
    );

    expect(unresolved.map((u) => u.split(' | ')[0])).toEqual(['no-entity']);
  });
});

describe('a type written as `import(…)`', () => {
  const c = f(
    'c.ts',
    'export interface I { a: string }',
    'export type T = I;',
    'export class K {}',
    'export namespace N { export interface J {} }',
  );

  it('references the type from where it is written', async () => {
    const { links, unresolved } = await found(
      c,
      f('barrel.ts', "export * from './c';"),
      f(
        'u.ts',
        "export function go(x: import('./c').I, y: Array<import('./barrel').T>) {}",
        "export type Both = Array<import('./c').K> | typeof import('./c').K;",
      ),
    );

    expect(links.sort()).toEqual([
      'REFERENCES u.ts|function|go -> c.ts|interface|I',
      'REFERENCES u.ts|function|go -> c.ts|type|T',
      'REFERENCES u.ts|type|Both -> c.ts|class|K',
      'REFERENCES u.ts|type|Both -> c.ts|class|K',
    ]);
    expect(unresolved).toEqual([]);
  });

  it('is unknown-export for a name that the module does not have', async () => {
    const { links, unresolved } = await found(
      c,
      f('u.ts', "export function go(x: import('./c').Nope) {}"),
    );

    expect(links).toEqual([]);
    expect(unresolved).toEqual(["unknown-export | u.ts|function|go @ 1:import('./c').Nope"]);
  });

  it('says nothing for a package, or for the module itself', async () => {
    const { unresolved } = await found(
      c,
      f('u.ts', "export function go(x: import('redux').Store, y: typeof import('./c')) {}"),
    );

    expect(unresolved).toEqual([]);
  });
});

describe('a call on a value that is reported as having no entity', () => {
  it.each([
    ['a default object', 'export default { a };', 'api.zzz();'],
    ['a default instance', 'export default new (class { m() {} })();', 'api.zzz();'],
    [
      'a value that a package made',
      "export default require('mongoose').model('U');",
      'api.zzz.deep();',
    ],
  ])('is not counted or reported again, for %s', async (_, exported, use) => {
    const methods = f('methods.js', 'export class M { zzz() {} deep() {} }');
    const m = f('m.js', 'function a() {}', exported);
    const u = f('u.js', "import api from './m';", `export function run() { ${use} }`);

    for (const files of [
      [m, u],
      [m, u, methods],
    ]) {
      const { unresolved } = await found(...files);
      const { output } = await resolve(files, ['.'], {
        configs: { 'package.json': '{"dependencies":{"mongoose":"8"}}' },
      });
      const alone = await resolve([m], ['.'], {
        configs: { 'package.json': '{"dependencies":{"mongoose":"8"}}' },
      });

      expect(unresolved).toEqual([`no-entity | u.js|function|run @ 2:api`]);
      // What `m.js` itself counts, and nothing for the call in `u.js`.
      expect(output.externalCallCount).toBe(alone.output.externalCallCount);
    }
  });
});

describe('a default export wrapped by a call other than `memo` or `forwardRef`', () => {
  it.each([
    ['`createStore`', 'export default createStore(RootReducer);'],
    ['a wrapper in `module.exports`', 'module.exports = createStore(RootReducer);'],
  ])('is no-entity, with no link to the argument: %s', async (_, exported) => {
    const taking = exported.startsWith('module')
      ? "const store = require('./store');"
      : "import store from './store';";
    const { links, unresolved } = await found(
      f(
        'store.js',
        "import { createStore } from 'redux';",
        'function RootReducer(s) { return s; }',
        exported,
      ),
      f('u.js', taking, 'export function run(send) { send(store); }'),
    );

    expect(links).toEqual([]);
    expect(unresolved).toEqual(['no-entity | u.js|function|run @ 2:store']);
  });
});

describe('modules that add each other’s names', () => {
  it('ends, and the other links are unaffected', async () => {
    const { links } = await found(
      f('a.js', 'module.exports = {};', "module.exports.run = require('./b').run;"),
      f('b.js', 'module.exports = {};', "module.exports.run = require('./a').run;"),
      f('c.js', 'module.exports = function c() {};', "module.exports.run = require('./c').run;"),
      f(
        'u.js',
        "const a = require('./a');",
        "const c = require('./c');",
        'function ok() {}',
        'function go() { a.run(); c.run(); ok(); }',
      ),
    );

    expect(links).toContain('CALLS u.js|function|go -> u.js|function|ok');
  });
});

describe('two spreads that give one name', () => {
  it.each([
    ['a default object', ['export default { ...base, ...admin };'], "import api from './o';"],
    [
      '`module.exports`',
      ['module.exports = { ...base, ...admin };'],
      "const api = require('./o');",
    ],
    ['a local object', ['export const api = { ...base, ...admin };'], "import { api } from './o';"],
  ])('links to the later one, in %s', async (_, exported, taking) => {
    const { links } = await found(
      f(
        'o.js',
        'export const base = { list() {} };',
        'export const admin = { list() {} };',
        ...exported,
      ),
      f('u.js', taking, 'export function go() { api.list(); }'),
    );

    expect(links.filter((link) => link.endsWith('.list'))).toEqual([
      'CALLS u.js|function|go -> o.js|method|admin.list',
    ]);
  });
});

describe('an export that `module.exports =` replaces or leaves behind', () => {
  const linked = async (statements: string[], taking: string) => {
    const { links } = await found(
      f('m.js', 'function a() {} function h() {} function real() {}', ...statements),
      f('u.js', taking, 'export function run() { helper(); }'),
    );
    return links.map((link) => link.split(' -> ')[1]);
  };

  it.each([
    ['`exports.x` written after it', ['module.exports = a;', 'exports.helper = h;']],
    ['`exports.x` written before it', ['exports.helper = h;', 'module.exports = a;']],
    ['`module.exports.x` written before it', ['module.exports.helper = h;', 'module.exports = a;']],
  ])('is not linked: %s', async (_, statements) => {
    for (const taking of ["const { helper } = require('./m');", "import { helper } from './m';"]) {
      expect(await linked(statements, taking)).not.toContain('m.js|function|h');
    }
  });

  it('is what the new object holds, not what was written before', async () => {
    const statements = ['exports.helper = h;', 'module.exports = { helper: real };'];

    expect(await linked(statements, "import { helper } from './m';")).toEqual([
      'm.js|function|real',
    ]);
  });

  it.each([
    ['`module.exports.x` written after it', ['module.exports = a;', 'module.exports.helper = h;']],
    ['`exports` set to it again', ['exports = module.exports = a;', 'exports.helper = h;']],
    ['no `module.exports =`', ['exports.helper = h;']],
  ])('is still linked: %s', async (_, statements) => {
    expect(await linked(statements, "import { helper } from './m';")).toEqual(['m.js|function|h']);
  });
});

describe('two types that a value takes in other ways', () => {
  const classes = f(
    'c.js',
    'export class A { send() {} }',
    'export class B { send() {} }',
    'export class C { send = make(); }',
  );
  const methods = 'c.js|method|A.send';
  const both = [methods, 'c.js|method|B.send'];

  const state = f(
    's.js',
    "import { A, B } from './c';",
    'export let t = new A();',
    'export function use(x) { if (x) t = new B(); }',
  );

  it.each([
    ['a variable of another file', ["import { t } from './s';"], 't.send();', both],
    ['a namespace of another file', ["import * as s from './s';"], 's.t.send();', both],
    ['a property set again', [], 'const o = { t: new A() }; o.t = new B(); o.t.send();', both],
    [
      'a class whose member is a field',
      [],
      'let t = new A(); if (x) t = new C(); t.send();',
      [methods],
    ],
  ])('is ambiguous for %s', async (_, imports, body, candidates) => {
    const { links, unresolved } = await found(
      classes,
      state,
      f('u.js', "import { A, B, C } from './c';", ...imports, `export function run(x) { ${body} }`),
    );

    expect(links.filter((link) => /-> \S+\|method\|/.test(link))).toEqual([]);
    expect(unresolved.map((u) => u.split(' | ')[0])).toEqual(['ambiguous']);
    expect(unresolved[0]?.split(' | ').slice(2)).toEqual(candidates);
  });

  it('still links where both values are of one type', async () => {
    const { links, unresolved } = await found(
      classes,
      f(
        'u.js',
        "import { A } from './c';",
        'export function run(x) { let t = new A(); if (x) t = new A(); t.send(); }',
      ),
    );

    expect(links).toContain('CALLS u.js|function|run -> c.js|method|A.send');
    expect(unresolved).toEqual([]);
  });
});

describe('a plain value taken apart from an imported object', () => {
  const config = f(
    'c.js',
    'export const config = { port: 3000, list: [1], run: () => {} };',
    'export default config;',
    'export class Client { timeout = 5; }',
    'export const client = new Client();',
  );

  it.each([
    ['a default import', "import config from './c';"],
    ['a named import', "import { config } from './c';"],
    ['`require`', "const { config } = require('./c');"],
  ])('is still the local variable, for %s', async (_, taking) => {
    const { links, unresolved } = await found(
      config,
      f(
        'u.js',
        taking,
        'const { port, list, run } = config;',
        'export function go() { list.push(1); run(); return port; }',
      ),
    );
    const fromGo = links
      .filter((link) => link.split(' ')[1] === 'u.js|function|go')
      .map((link) => link.split(' -> ')[1]);

    expect(fromGo.sort()).toEqual([
      'c.js|method|config.run',
      'u.js|variable|list',
      'u.js|variable|port',
    ]);
    expect(unresolved.filter((each) => each.includes('function|go'))).toEqual([]);
  });

  it('is still the local variable, for a field of an instance', async () => {
    const { links } = await found(
      config,
      f(
        'u.js',
        "import { client } from './c';",
        'const { timeout } = client;',
        'export function go() { return timeout; }',
      ),
    );

    expect(links).toContain('REFERENCES u.js|function|go -> u.js|variable|timeout');
  });
});

describe('members of a required module that are no missing export', () => {
  const s = f('s.js', 'exports.init = function init() {};');
  const ran = (body: string) =>
    found(s, f('u.js', "const s = require('./s');", `export function go(k) { ${body} }`));

  it('a property that is written reports nothing', async () => {
    const { unresolved } = await ran('s.ready = true;');

    expect(unresolved).toEqual([]);
  });

  it.each(['hasOwnProperty', 'toString'])('`%s` is a call out of the project', async (name) => {
    const { unresolved, external } = await ran(`return s.${name}(k);`);

    expect(unresolved).toEqual([]);
    expect(external).toBe(1);
  });

  it.each(['return s.ready;', 's.ready += 1;', 's.ready.now = true;'])(
    'a name that is read is still reported: `%s`',
    async (body) => {
      const { unresolved } = await ran(body);

      expect(unresolved.map((each) => each.split(' | ')[0])).toEqual(['unknown-export']);
    },
  );
});

describe('a property set to another type from another file', () => {
  it('is ambiguous', async () => {
    const { links, unresolved } = await found(
      f('c.js', 'export class A { send() {} }', 'export class B { send() {} }'),
      f('s.js', "import { A } from './c';", 'export const o = { t: new A() };'),
      f(
        'u.js',
        "import { B } from './c';",
        "import { o } from './s';",
        'export function set() { o.t = new B(); }',
        'export function run() { o.t.send(); }',
      ),
    );

    expect(links.filter((link) => /-> \S+\|method\|/.test(link))).toEqual([]);
    expect(unresolved.map((each) => each.split(' | ')[0])).toEqual(['ambiguous']);
  });
});

describe('`module.exports =` that keeps the earlier exports', () => {
  it.each([
    'module.exports = exports;',
    'module.exports = module.exports;',
    'module.exports = { ...module.exports, b: 1 };',
    'module.exports = { b: 1, ...exports };',
  ])('still links a name added before `%s`', async (statement) => {
    const { links } = await found(
      f('m.js', 'function a() {}', 'exports.a = a;', statement),
      f('u.js', "import { a } from './m';", 'export function go() { a(); }'),
    );

    expect(links).toContain('CALLS u.js|function|go -> m.js|function|a');
  });

  it('takes the name that the new object writes after the spread', async () => {
    const { links } = await found(
      f(
        'm.js',
        'function a() {} function other() {}',
        'exports.a = a;',
        'module.exports = { ...module.exports, a: other };',
      ),
      f('u.js', "import { a } from './m';", 'export function go() { a(); }'),
    );

    expect(links).not.toContain('CALLS u.js|function|go -> m.js|function|a');
  });
});

describe('an object taken apart from an imported object', () => {
  const files = (...body: string[]) => [
    f('a.js', 'export function getAll() {}'),
    f(
      'c.js',
      "import { getAll } from './a';",
      'export const api = { users: { getAll }, deep: { users: { getAll } } };',
    ),
    f('u.js', "import { api } from './c';", ...body),
  ];

  it.each([
    ['at the top of the file', 'const { users } = api;', 'users'],
    ['under another name', 'const { users: people } = api;', 'people'],
    ['two levels down', 'const { deep: { users } } = api;', 'users'],
  ])('links a call on it, %s', async (_, taking, name) => {
    const { links, external } = await found(
      ...files(taking, `export function go() { ${name}.getAll(); return ${name}; }`),
    );

    expect(links).toContain('CALLS u.js|function|go -> a.js|function|getAll');
    expect(links).toContain(`REFERENCES u.js|function|go -> u.js|variable|${name}`);
    expect(external).toBe(0);
  });

  it('links a call on it inside a function', async () => {
    const { links, external } = await found(
      ...files('export function go() { const { users } = api; users.getAll(); }'),
    );

    expect(links).toContain('CALLS u.js|function|go -> a.js|function|getAll');
    expect(external).toBe(0);
  });
});

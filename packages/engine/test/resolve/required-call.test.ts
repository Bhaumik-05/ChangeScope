import { describe, expect, it } from 'vitest';
import { file, resolve } from './helpers.ts';

// F04 AC5: a module that is called, constructed or extended where it is required. Every expected
// link, unresolved entry and count is worked out by hand from the sample.

const f = (path: string, ...lines: string[]) => file(path, `${lines.join('\n')}\n`);

/** What `u` links and reports, and the external calls of all files. */
async function found(...files: ReturnType<typeof file>[]) {
  const { links, unresolved, output } = await resolve(files, ['.'], {
    configs: { 'package.json': '{"dependencies":{"express":"5","debug":"4","mongoose":"8"}}' },
  });
  return {
    links: links.filter((link) => / u\.[jt]s\|/.test(link)),
    unresolved: unresolved.filter((each) => / \| u\.[jt]s\|/.test(each)),
    external: output.externalCallCount,
  };
}

const functions = [
  ['an anonymous function', ['module.exports = function (app) {};'], 'default'],
  ['an arrow function', ['module.exports = (app) => {};'], 'default'],
  ['a named function', ['function setup(app) {}', 'module.exports = setup;'], 'setup'],
] as const;

describe('a function called where its module is required', () => {
  it.each(functions.flatMap((each) => (['js', 'ts'] as const).map((ext) => [...each, ext])))(
    'is linked for %s (%j, `%s`), from a .%s file',
    async (_, setup, name, ext) => {
      const at = `u.${ext}|function|start`;
      const result = await found(
        f('setup.js', ...setup),
        f(`u.${ext}`, "function start(app) { require('./setup')(app); }", "require('./setup')(1);"),
      );

      expect(result).toEqual({
        links: [
          `CALLS u.${ext}|file|u.${ext} -> setup.js|function|${name} call @ 2:require('./setup')(1)`,
          `CALLS ${at} -> setup.js|function|${name} call @ 1:require('./setup')(app)`,
        ],
        unresolved: [],
        external: 0,
      });
    },
  );

  it('is linked through a module that passes it on', async () => {
    const { links } = await found(
      f('setup.js', 'module.exports = function (app) {};'),
      f('index.js', "module.exports = require('./setup');"),
      f('u.js', "require('./index')(1);"),
    );

    expect(links).toEqual([
      "CALLS u.js|file|u.js -> setup.js|function|default call @ 1:require('./index')(1)",
    ]);
  });
});

describe('a call where the required module exports no function', () => {
  it.each([
    ['an object', ['function a() {}', 'module.exports = { a };'], 0],
    ['a plain value', ['module.exports = 5;'], 0],
    ['only names', ['exports.a = function () {};'], 0],
    ['nothing', ['const x = 1;'], 0],
    // `require('mongoose').model('U')` is the external call.
    ['what a package made', ["module.exports = require('mongoose').model('U');"], 1],
  ])('is no-entity for %s', async (_, m, external) => {
    expect(await found(f('m.js', ...m), f('u.js', "require('./m')(1);"))).toEqual({
      links: [],
      unresolved: ["no-entity | u.js|file|u.js @ 1:require('./m')(1)"],
      external,
    });
  });

  it('is ambiguous when it can export either of two functions', async () => {
    const m = ['function a() {}', 'function b() {}', 'if (process.env.X) module.exports = a;'];
    const result = await found(
      f('m.js', ...m, 'else module.exports = b;'),
      f('u.js', "require('./m')(1);"),
    );

    expect(result.links).toEqual([]);
    expect(result.unresolved).toEqual([
      "ambiguous | u.js|file|u.js @ 1:require('./m')(1) | m.js|function|a | m.js|function|b",
    ]);
  });

  it('adds nothing to the report of a module that is not found', async () => {
    expect(await found(f('u.js', "require('./gone')(1);"))).toEqual({
      links: [],
      unresolved: ["module-not-found | u.js|file|u.js @ 1:require('./gone')"],
      external: 0,
    });
  });
});

describe('a package called where it is required', () => {
  it('is external, also when a module of the project passes it on', async () => {
    const result = await found(
      f('app.js', "module.exports = require('express');"),
      f('u.js', "require('express')();", "require('debug')('app');", "require('./app')();"),
    );

    expect(result).toEqual({ links: [], unresolved: [], external: 3 });
  });
});

describe('a global that a module exports', () => {
  it.each(['fetch', 'process.env.HANDLER', 'undeclared'])('is external: `%s`', async (name) => {
    const m = f('m.js', `module.exports = ${name};`);
    const external = { links: [], unresolved: [], external: 1 };

    expect(await found(m, f('u.js', "require('./m')(1);"))).toEqual(external);
    expect(await found(m, f('u.js', "const s = require('./m');", 's(1);'))).toEqual(external);
  });
});

describe('the other ways to use a required module', () => {
  it('keep their links', async () => {
    const { links, unresolved } = await found(
      f('setup.js', 'module.exports = function (app) {};'),
      f('m.js', 'exports.x = function () {};'),
      f('c.js', 'class A { run() {} }', 'module.exports = A;'),
      f(
        'u.js',
        "const s = require('./setup');",
        's(1);',
        "require('./m').x();",
        "const a = new (require('./c'))();",
        'a.run();',
      ),
    );

    expect(links).toEqual(
      [
        'CALLS u.js|file|u.js -> c.js|method|A.run call @ 5:a.run()',
        "CALLS u.js|file|u.js -> m.js|function|x call @ 3:require('./m').x()",
        'CALLS u.js|file|u.js -> setup.js|function|default call @ 2:s(1)',
        "CALLS u.js|file|u.js -> c.js|class|A new @ 4:new (require('./c'))()",
      ].sort(),
    );
    expect(unresolved).toEqual([]);
  });

  it('include a class that is extended', async () => {
    const { links, unresolved } = await found(
      f('c.js', 'class A { run() {} }', 'module.exports = A;'),
      f('u.js', "class B extends require('./c') {}"),
    );

    expect(links).toEqual(["REFERENCES u.js|class|B -> c.js|class|A extends @ 1:require('./c')"]);
    expect(unresolved).toEqual([]);
  });

  it('leave a member of what a package made as it was: external, and not reported', async () => {
    const result = await found(
      f('model.js', "module.exports = require('mongoose').model('U');"),
      f('u.js', "require('./model').find();"),
    );

    expect(result).toEqual({ links: [], unresolved: [], external: 2 });
  });
});

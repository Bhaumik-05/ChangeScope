import { describe, expect, it } from 'vitest';
import { file, resolve } from './helpers.ts';

// F04 T6: calls with no proven target and the external count (AC12, AC13). Every expected link,
// unresolved entry and count is worked out by hand from the sample.

const lines = (...text: string[]) => `${text.join('\n')}\n`;
const manifest = JSON.stringify({
  dependencies: {
    axios: '1',
    express: '5',
    jsonwebtoken: '9',
    lodash: '4',
    mongoose: '8',
    react: '19',
    'react-router-dom': '7',
    zod: '3',
  },
});

/** A class with a method of each name, which nothing imports. */
const methods = (...names: string[]) =>
  file('methods.ts', `export class M { ${names.map((name) => `${name}() {}`).join(' ')} }\n`);

async function calls(...files: ReturnType<typeof file>[]) {
  const { links, unresolved, output } = await resolve(files, ['.'], {
    configs: { 'package.json': manifest },
  });
  return {
    links: links.map((link) =>
      link.replace(/ (?:call|new|reference|jsx|extends|implements|member) @ .*$/s, ''),
    ),
    unresolved,
    external: output.externalCallCount,
  };
}

/** The sample alone, and beside a `method` of each of these names. */
async function bothWays(files: ReturnType<typeof file>[], ...names: string[]) {
  return [await calls(...files), await calls(...files, methods(...names))] as const;
}

describe('a function or member of a package or of a global', () => {
  it('is external, even if the project has a method of that name', async () => {
    const sample = [
      file(
        'u.js',
        lines(
          "const express = require('express');",
          "import axios from 'axios';",
          'express.json(); express(); console.log(1); axios.defaults.headers.get();',
          "require('express').Router();",
        ),
      ),
    ];

    for (const found of await bothWays(sample, 'json', 'log', 'get', 'Router')) {
      expect(found).toEqual({ links: [], unresolved: [], external: 5 });
    }
  });

  it('includes `super` of a class of a package', async () => {
    const sample = [
      file(
        'p.js',
        lines(
          "import { Component } from 'react';",
          'export class Page extends Component {',
          '  constructor(props) { super(props); }',
          '  componentDidMount() { super.componentDidMount(); }',
          '}',
        ),
      ),
    ];

    const links = [
      'REFERENCES p.js|component|Page -> p.js|method|Page.componentDidMount',
      'REFERENCES p.js|component|Page -> p.js|method|Page.constructor',
    ];
    for (const found of await bothWays(sample, 'componentDidMount')) {
      expect(found).toEqual({ links, unresolved: [], external: 2 });
    }
  });

  it('includes a member that the compiler knows from its libraries', async () => {
    const sample = [
      file('u.ts', "const seen = new Map();\nseen.get(1); 'a,b'.split(','); [1].map(String);\n"),
    ];

    for (const found of await bothWays(sample, 'get', 'split', 'map')) {
      expect(found.unresolved).toEqual([]);
      expect(found.external).toBe(4);
    }
  });
});

describe('a name that a module of the project passes on from a package', () => {
  it('is external through `export *`, `export … from` and an export of an import', async () => {
    const sample = [
      file(
        'lib.ts',
        lines(
          "import axios from 'axios';",
          "export * from 'lodash';",
          "export { z, z as schema } from 'zod';",
          "export * as router from 'react-router-dom';",
          'export { axios };',
          'export default axios;',
        ),
      ),
      file('barrel.ts', "export * from './lib';\n"),
      file(
        'u.tsx',
        lines(
          "import http, { axios, debounce, router, schema, z } from './barrel';",
          "import own from './lib';",
          "import * as all from './barrel';",
          'debounce(); new debounce(); debounce`x`;', // 3
          'z.object(); schema.string(); axios.get(); own.post();', // 4
          'all.debounce(); all.z.object(); all["z"].lazy();', // 2, and `all["z"]`
          'export const page = <router.Link />;', // 1
        ),
      ),
    ];
    const names = ['object', 'string', 'get', 'post', 'lazy', 'debounce'];

    for (const found of await bothWays(sample, ...names)) {
      // `export default` passes nothing through `export *`, so `http` is a name of nothing.
      expect(found.unresolved).toEqual([
        "unknown-export | u.tsx|file|u.tsx @ 1:import http, { axios, debounce, router, schema, z } from './barrel'",
      ]);
      expect(found.external).toBe(11);
    }
  });

  it('is external through CommonJS exports', async () => {
    const sample = [
      file('app.js', "module.exports = require('express');\n"),
      file(
        'deps.js',
        lines(
          "const jwt = require('jsonwebtoken');",
          "exports.db = require('mongoose');",
          "exports.Schema = require('mongoose').Schema;",
          'exports.jwt = jwt;',
        ),
      ),
      file(
        'u.js',
        lines(
          "const express = require('./app');",
          "const { db, Schema } = require('./deps');",
          "const deps = require('./deps');",
          'express(); express.Router();', // 2
          'db.connect(); new Schema();', // 2
          "deps.jwt.sign(); require('./deps').db.model();", // 2
        ),
      ),
    ];

    for (const found of await bothWays(sample, 'Router', 'connect', 'sign', 'model')) {
      expect(found).toEqual({ links: [], unresolved: [], external: 6 });
    }
  });

  it('leaves the names that the project declares, and the ones it does not have', async () => {
    const found = await calls(
      file('lib.ts', "export * from 'lodash';\nexport function own() {}\n"),
      file('plain.ts', "export * from './lib';\n"),
      file('local.ts', 'export const a = 1;\n'),
      file(
        'u.ts',
        lines(
          "import { own } from './plain';",
          "import { gone } from './local';",
          'own(); gone();',
        ),
      ),
    );

    expect(found).toEqual({
      links: ['CALLS u.ts|file|u.ts -> lib.ts|function|own'],
      unresolved: ["unknown-export | u.ts|file|u.ts @ 2:import { gone } from './local'"],
      external: 0,
    });
  });
});

describe('a member of a value of unknown type', () => {
  it('is external, or unknown-receiver when a method has the name', async () => {
    const sample = [
      file('u.js', 'export function run(res, items) { res.status(); items.reduce(); }\n'),
    ];
    const [alone, beside] = await bothWays(sample, 'status');

    expect(alone).toEqual({ links: [], unresolved: [], external: 2 });
    expect(beside).toEqual({
      links: [],
      unresolved: [
        'unknown-receiver | u.js|function|run @ 1:res.status() | methods.ts|method|M.status',
      ],
      external: 1,
    });
  });

  it('lists every method of the name, sorted', async () => {
    const { unresolved } = await calls(
      file('z.ts', 'export class Z { go() {} }\n'),
      file('a.ts', 'export class A { go() {} }\n'),
      file('u.js', 'export function run(x) { x.go(); }\n'),
    );

    expect(unresolved).toEqual([
      'unknown-receiver | u.js|function|run @ 1:x.go() | a.ts|method|A.go | z.ts|method|Z.go',
    ]);
  });

  it('includes a value that a package returned, which is still referenced', async () => {
    const sample = [
      file(
        'u.js',
        lines(
          "import axios from 'axios';",
          'export const api = axios.create();',
          'export function load() { api.get(); }',
        ),
      ),
    ];
    const [alone, beside] = await bothWays(sample, 'get');
    const links = ['REFERENCES u.js|function|load -> u.js|variable|api'];

    expect(alone).toEqual({ links, unresolved: [], external: 2 });
    expect(beside).toEqual({
      links,
      unresolved: ['unknown-receiver | u.js|function|load @ 3:api.get() | methods.ts|method|M.get'],
      external: 1,
    });
  });

  it('includes a member of a project entity that is no entity', async () => {
    const sample = [
      file('m.js', "import express from 'express';\nexport const router = express.Router();\n"),
      file('u.js', "import { router } from './m';\nrouter.post('/', 1);\n"),
    ];
    const [alone, beside] = await bothWays(sample, 'post');
    const links = ['REFERENCES u.js|file|u.js -> m.js|variable|router'];

    expect(alone).toEqual({ links, unresolved: [], external: 2 });
    expect(beside).toEqual({
      links,
      unresolved: [
        "unknown-receiver | u.js|file|u.js @ 2:router.post('/', 1) | methods.ts|method|M.post",
      ],
      external: 1,
    });
  });

  it('makes no link to an implementation of an interface', async () => {
    const sample = [
      file(
        'u.ts',
        lines(
          'export interface IService { run(): void }',
          'export function go(svc: IService) { svc.run(); }',
        ),
      ),
    ];
    const [alone, beside] = await bothWays(sample, 'run');
    const links = ['REFERENCES u.ts|function|go -> u.ts|interface|IService'];

    expect(alone).toEqual({ links, unresolved: [], external: 1 });
    expect(beside).toEqual({
      links,
      unresolved: ['unknown-receiver | u.ts|function|go @ 2:svc.run() | methods.ts|method|M.run'],
      external: 0,
    });
  });

  it('says nothing about a member that is only read', async () => {
    const sample = [file('u.js', 'export function read(res) { return res.body; }\n')];

    for (const found of await bothWays(sample, 'body')) {
      expect(found).toEqual({ links: [], unresolved: [], external: 0 });
    }
  });
});

describe('a value of more than one project type', () => {
  const classes = file('c.ts', 'export class A { run() {} }\nexport class B { run() {} }\n');

  it.each([
    ['a union type', 'u.ts', 'export function go(x: A | B) { x.run(); }'],
    [
      'either of two instances',
      'u.js',
      'export function go(f) { const x = f ? new A() : new B(); x.run(); }',
    ],
  ])('is ambiguous for %s, with no link', async (_, path, use) => {
    const sample = [classes, file(path, lines("import { A, B } from './c';", use))];

    // A `run` of another class is no candidate.
    for (const { links, unresolved, external } of await bothWays(sample, 'run')) {
      expect(links.filter((link) => link.includes('|method|'))).toEqual([]);
      expect(unresolved).toEqual([
        `ambiguous | ${path}|function|go @ 2:x.run() | c.ts|method|A.run | c.ts|method|B.run`,
      ]);
      expect(external).toBe(0);
    }
  });
});

describe('a global that another file declares', () => {
  const classA = file('c.ts', 'export class A { run() {} }\n');
  /** The links and reports of the files that use the global. */
  const ofUsers = (found: string[]) => found.filter((row) => /(^| )with(out)?\.ts\|/.test(row));

  it.each([
    ['declare var', 'a.d.ts', "declare var svc: import('./c').A;"],
    ['declare const', 'a.d.ts', "declare const svc: import('./c').A;"],
    [
      'declare function',
      'a.d.ts',
      'declare function svc(): void;\ndeclare namespace svc { function run(): void; }',
    ],
    ['declare class', 'a.d.ts', 'declare class svc { static run(): void; }'],
    ['declare global', 'g.ts', "declare global { var svc: import('./c').A }\nexport {};"],
  ])('is external when it is a `%s`, with no link or report', async (_, path, declaration) => {
    // The declaring file is imported where it is a module, which still binds no name.
    const loads = path === 'g.ts' ? "import './g';\n" : '';
    const { links, unresolved, external } = await calls(
      classA,
      file(path, `${declaration}\n`),
      file('with.ts', `import { A } from './c';\n${loads}svc.run();\n`),
      file('without.ts', 'svc.run();\n'),
    );

    expect(ofUsers(links)).toEqual([]);
    expect(unresolved).toEqual([]);
    expect(external).toBe(2);
  });

  it('is external however it is reached, and is not referenced', async () => {
    const { links, unresolved, external } = await calls(
      classA,
      file(
        'a.d.ts',
        lines(
          "declare var svc: import('./c').A;",
          'declare function start(): void;',
          'declare class Box { open(): void }',
          "interface Window { svc: import('./c').A }",
        ),
      ),
      file(
        'with.ts',
        lines(
          "import { A } from './c';",
          'start(); new Box(); start`x`;', // 3
          "globalThis.svc.run(); window.svc.run(); svc['run']();", // 3
          'export const read = [svc, svc.run];',
        ),
      ),
    );

    expect(ofUsers(links)).toEqual([]);
    expect(unresolved).toEqual([]);
    expect(external).toBe(6);
  });

  it('leaves the links of imported and local names, and of its own file', async () => {
    const { links, unresolved, external } = await calls(
      classA,
      file('a.d.ts', "declare var svc: import('./c').A;\ndeclare var other: typeof svc;\n"),
      file(
        'with.ts',
        lines(
          "import { A } from './c';",
          'export function go(x: A) { x.run(); new A().run(); }',
          'export function own() { const svc = new A(); svc.run(); }',
        ),
      ),
    );

    expect(ofUsers(links).sort()).toEqual(
      [
        'REFERENCES with.ts|function|go -> c.ts|class|A',
        'CALLS with.ts|function|go -> c.ts|method|A.run',
        'CALLS with.ts|function|go -> c.ts|method|A.run',
        'CALLS with.ts|function|go -> c.ts|class|A',
        'CALLS with.ts|function|own -> c.ts|class|A',
        'CALLS with.ts|function|own -> c.ts|method|A.run',
      ].sort(),
    );
    expect(links).toContain('REFERENCES a.d.ts|variable|other -> a.d.ts|variable|svc');
    expect(unresolved).toEqual([]);
    expect(external).toBe(0);
  });
});

describe('a computed member and a value called directly', () => {
  it('references a project entity and reports computed-member', async () => {
    const sample = [
      file(
        'u.js',
        lines('export const handlers = { a() {} };', 'export function go(t) { handlers[t](); }'),
      ),
    ];

    for (const found of await bothWays(sample, 'a', 't')) {
      expect(found).toEqual({
        links: ['REFERENCES u.js|function|go -> u.js|variable|handlers'],
        unresolved: ['computed-member | u.js|function|go @ 2:handlers[t]()'],
        external: 0,
      });
    }
  });

  it('says nothing about a parameter or a local value', async () => {
    const sample = [
      file(
        'u.js',
        'export function go(callback, list) { const x = callback; callback(); x(); list[0](); }\n',
      ),
    ];

    for (const found of await bothWays(sample, 'callback', 'x')) {
      expect(found).toEqual({ links: [], unresolved: [], external: 0 });
    }
  });

  it('adds nothing to the report of an import that failed', async () => {
    const sample = [file('u.js', "import { x } from './missing';\nx(); x.run(); new x.Thing();\n")];

    for (const found of await bothWays(sample, 'run', 'Thing')) {
      expect(found).toEqual({
        links: [],
        unresolved: ["module-not-found | u.js|file|u.js @ 1:import { x } from './missing'"],
        external: 0,
      });
    }
  });
});

describe('the external call count (AC13)', () => {
  it('counts calls, `new`, tagged templates and component tags that leave the project', async () => {
    const found = await calls(
      file(
        'App.jsx',
        lines(
          "import { useState } from 'react';",
          "import { Link } from 'react-router-dom';",
          "const fs = require('fs');",
          'function Local() { return <div />; }',
          'export function App({ Icon }) {',
          '  const [n, setN] = useState(0);', // 1
          '  console.log(n);', // 2
          '  setN(1);', // a local value
          "  fs.readFileSync('x');", // 3
          '  new Date();', // 4
          '  String.raw`x`;', // 5
          "  import('react');", // not a call that counts
          '  return <main><Link to="/" /><Local /><Icon /></main>;', // 6: `Link`
          '}',
        ),
      ),
    );

    expect(found).toEqual({
      links: ['RENDERS App.jsx|component|App -> App.jsx|component|Local'],
      unresolved: [],
      external: 6,
    });
  });
});

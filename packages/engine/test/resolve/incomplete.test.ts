import { describe, expect, it } from 'vitest';
import { file, resolve } from './helpers.ts';

// F04 T7: what cannot be linked (AC14). Every expected link, unresolved entry and limitation is
// worked out by hand from the sample.

const lines = (...text: string[]) => `${text.join('\n')}\n`;
const manifest = {
  'package.json': JSON.stringify({ dependencies: { mongoose: '8', 'react-redux': '9' } }),
};

/** `type source -> target` of each link that is not an `IMPORTS`. */
const pairs = (links: string[]) =>
  links.map((link) => link.replace(/ (?:call|new|reference|jsx|extends) @ .*$/s, ''));

describe('a file that was skipped', () => {
  it('is skipped-target, once, and the other links are unaffected', async () => {
    const { links, unresolved, output } = await resolve(
      [
        file('ok.ts', 'export function ok() {}\n'),
        file(
          'u.ts',
          lines(
            "import { big } from './big';",
            "import data from './data.json';",
            "import { ok } from './ok';",
            'big(); big(); data; ok();',
          ),
        ),
      ],
      ['.'],
      { skipped: ['big.ts', 'data.json'] },
    );

    expect(pairs(links)).toEqual(['CALLS u.ts|file|u.ts -> ok.ts|function|ok']);
    expect(unresolved).toEqual([
      "skipped-target | u.ts|file|u.ts @ 1:import { big } from './big'",
      "skipped-target | u.ts|file|u.ts @ 2:import data from './data.json'",
    ]);
    expect(output.externalCallCount).toBe(0);
  });
});

describe('a declaration with no entity', () => {
  it('is no-entity at each use of a wrapped default export', async () => {
    const { links, unresolved } = await resolve(
      [
        file(
          'page.jsx',
          lines(
            "import { connect } from 'react-redux';",
            'function Page() { return <p />; }',
            'export default connect(null)(Page);',
          ),
        ),
        file(
          'App.jsx',
          lines(
            "import Connected from './page';",
            'export function App() { return <Connected />; }',
            'export function keep() { return [Connected]; }',
          ),
        ),
      ],
      ['.'],
      { configs: manifest },
    );

    // `Page` is given to `connect` in its own file, at its top level.
    expect(pairs(links)).toEqual(['REFERENCES page.jsx|file|page.jsx -> page.jsx|component|Page']);
    expect(unresolved).toEqual([
      'no-entity | App.jsx|component|App @ 2:<Connected />',
      'no-entity | App.jsx|function|keep @ 3:Connected',
    ]);
  });

  it('follows into a default object or instance, and reports the value itself', async () => {
    const { links, unresolved } = await resolve([
      file('api.js', lines('function a() {}', 'export default { a };')),
      file('svc.js', lines('class S { m() {} }', 'export default new S();')),
      file(
        'u.js',
        lines(
          "import api from './api';",
          "import svc from './svc';",
          'export function go(keep) { api.a(); api.missing; keep(api); svc.m(); keep(svc); }',
        ),
      ),
    ]);

    expect(pairs(links).filter((link) => link.includes('u.js|'))).toEqual([
      'CALLS u.js|function|go -> api.js|function|a',
      'CALLS u.js|function|go -> svc.js|method|S.m',
    ]);
    expect(unresolved).toEqual([
      'no-entity | u.js|function|go @ 3:api',
      'no-entity | u.js|function|go @ 3:api',
      'no-entity | u.js|function|go @ 3:svc',
    ]);
  });

  it('covers a model made by a package and a form with no entity', async () => {
    const { links, unresolved, output } = await resolve(
      [
        file(
          'user.js',
          lines("const mongoose = require('mongoose');", "module.exports = mongoose.model('U');"),
        ),
        file('theme.ts', 'export namespace Theme {}\n'),
        file(
          'u.ts',
          lines(
            "const User = require('./user');",
            "import * as themes from './theme';",
            'export function go() { User.find(); return themes.Theme; }',
          ),
        ),
      ],
      ['.'],
      { configs: manifest },
    );

    expect(pairs(links)).toEqual([]);
    expect(unresolved).toEqual([
      'no-entity | u.ts|function|go @ 3:User',
      'no-entity | u.ts|function|go @ 3:themes.Theme',
    ]);
    // `mongoose.model`; `User.find` is a call on what is reported, and is not counted again.
    expect(output.externalCallCount).toBe(1);
  });

  it('says nothing about a parameter, a local value, a type parameter or a global', async () => {
    const { unresolved } = await resolve([
      file('env.d.ts', 'declare const VERSION: string;\n'),
      file(
        'u.ts',
        lines(
          'export type Box<T> = T[];',
          'export class K<U> { v?: U; }',
          'export function go<V>(p: V) { const l = { q: 1 }; for (const x of [p]) x; return l.q + VERSION; }',
        ),
      ),
    ]);

    expect(unresolved).toEqual([]);
  });
});

describe('a syntax error', () => {
  const caller = file('u.js', lines("import { bad, good } from './lib';", 'good(); bad();'));

  it('inside the target is no-entity; the rest of its file is linked', async () => {
    const { links, unresolved } = await resolve([
      file('lib.js', lines('export function good() {}', 'export function bad() { const = 1; }')),
      caller,
    ]);

    expect(pairs(links)).toEqual(['CALLS u.js|file|u.js -> lib.js|function|good']);
    expect(unresolved).toEqual(['no-entity | u.js|file|u.js @ 2:bad()']);
  });

  it('outside the target changes nothing', async () => {
    const { links, unresolved } = await resolve([
      file('lib.js', lines('export function good() {}', 'export function bad() {}', 'const = 1;')),
      caller,
    ]);

    expect(pairs(links)).toEqual([
      'CALLS u.js|file|u.js -> lib.js|function|bad',
      'CALLS u.js|file|u.js -> lib.js|function|good',
    ]);
    expect(unresolved).toEqual([]);
  });
});

describe('a file that is nested too deeply', () => {
  it.each([
    ['a long chain', `export const x = a${'.b'.repeat(3000)};\n`],
    ['deep brackets', `export const x = ${'['.repeat(20000)}${']'.repeat(20000)};\n`],
  ])('with %s has no links, and an import of it is no-entity', async (_, text) => {
    const { links, unresolved, output } = await resolve([
      file('deep.js', text),
      file('ok.js', 'export function ok() {}\n'),
      file(
        'u.js',
        lines("import { x } from './deep';", "import { ok } from './ok';", 'x(); ok();'),
      ),
    ]);

    expect(pairs(links)).toEqual(['CALLS u.js|file|u.js -> ok.js|function|ok']);
    expect(unresolved).toEqual(["no-entity | u.js|file|u.js @ 1:import { x } from './deep'"]);
    // F03 gives the limitation itself when it could not read the file either.
    expect(output.limitations.every((l) => l.path === 'deep.js' && l.code === 'PARSE_ERROR')).toBe(
      true,
    );
  });
});

describe('a configuration that cannot be read', () => {
  it('leaves the other links unaffected', async () => {
    const { links, unresolved, output } = await resolve(
      [
        file('ok.ts', 'export function ok() {}\n'),
        file('u.ts', "import { ok } from './ok';\nok();\n"),
      ],
      ['.'],
      { configs: { 'tsconfig.json': '{' } },
    );

    expect(pairs(links)).toEqual(['CALLS u.ts|file|u.ts -> ok.ts|function|ok']);
    expect(unresolved).toEqual([]);
    expect(output.limitations.map((l) => `${l.code} ${l.path}`)).toEqual([
      'CONFIG_NOT_READ tsconfig.json',
    ]);
  });
});

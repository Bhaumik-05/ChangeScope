import { describe, expect, it } from 'vitest';
import { file, resolve } from './helpers.ts';

// F04 T5: module resolution (AC2, AC3, AC4). Every expected link and unresolved entry is worked out
// by hand from the sample.

const lines = (...text: string[]) => `${text.join('\n')}\n`;
const json = (value: unknown) => JSON.stringify(value);

/** `source -> target` of each `IMPORTS`. */
const imported = (rows: string[]) =>
  rows
    .filter((row) => row.startsWith('IMPORTS'))
    .map((row) => row.slice('IMPORTS '.length).split(' import @ ')[0]);

const fileRow = (from: string, to: string) =>
  `${from}|file|${from.split('/').pop()} -> ${to}|file|${to.split('/').pop()}`;

/** A file that imports `f` from the specifier and calls it. */
const caller = (specifier: string, path = 'main.ts') =>
  file(path, `import { f } from '${specifier}';\nf();\n`);
const target = (path: string) => file(path, 'export function f() {}\n');

describe('a component and a helper through an alias (AC2)', () => {
  it.each(['tsconfig.json', 'jsconfig.json'])('follows the alias of %s', async (config) => {
    const { rows, unresolved } = await resolve(
      [
        file('src/utils/format.ts', 'export function format(n: number) { return n; }\n'),
        file(
          'src/Price.jsx',
          lines(
            "import { format } from '@/utils/format';",
            'export function Price() { return <b>{format(1)}</b>; }',
          ),
        ),
      ],
      ['.'],
      { configs: { [config]: json({ compilerOptions: { paths: { '@/*': ['./src/*'] } } }) } },
    );

    expect(rows).toEqual([
      'CALLS src/Price.jsx|component|Price -> src/utils/format.ts|function|format call @ 2:format(1)',
      "IMPORTS src/Price.jsx|file|Price.jsx -> src/utils/format.ts|file|format.ts import @ 1:import { format } from '@/utils/format'",
    ]);
    expect(unresolved).toEqual([]);
  });
});

describe('a shared module (AC3)', () => {
  it('links only the component that calls the function', async () => {
    const { rows } = await resolve([
      file('shared.ts', 'export function total() {}\nexport const unit = 1;\n'),
      file(
        'A.jsx',
        "import { total } from './shared';\nexport function A() { total(); return <b />; }\n",
      ),
      file(
        'B.jsx',
        "import { unit } from './shared';\nexport function B() { return <b>{unit}</b>; }\n",
      ),
    ]);

    expect(rows.filter((row) => row.includes('|function|total'))).toEqual([
      'CALLS A.jsx|component|A -> shared.ts|function|total call @ 2:total()',
    ]);
    expect(imported(rows)).toEqual([fileRow('A.jsx', 'shared.ts'), fileRow('B.jsx', 'shared.ts')]);
  });
});

describe('each step of module resolution (AC4)', () => {
  it.each([
    ['./lib', ['lib.ts', 'lib.tsx', 'lib.js'], 'lib.ts'],
    ['./lib', ['lib.tsx', 'lib.js'], 'lib.tsx'],
    ['./lib', ['lib.js', 'lib.jsx'], 'lib.js'],
    ['./lib', ['lib.jsx', 'lib/index.ts'], 'lib.jsx'],
    ['./lib', ['lib/index.ts'], 'lib/index.ts'],
    ['./lib.js', ['lib.ts'], 'lib.ts'],
    ['./lib.jsx', ['lib.tsx'], 'lib.tsx'],
  ])('resolves %s among %j to %s', async (specifier, paths, found) => {
    const { rows } = await resolve([...paths.map(target), caller(specifier)]);

    expect(imported(rows)).toEqual([fileRow('main.ts', found)]);
  });

  it('follows `extends`, with paths counted from the configuration that writes them', async () => {
    const { rows, unresolved } = await resolve(
      [target('shared/lib.ts'), caller('~lib', 'app/src/main.ts')],
      ['.'],
      {
        configs: {
          'config/base.json':
            '{ // a comment\n "compilerOptions": { "paths": { "~lib": ["../shared/lib"], }, }, }',
          'app/tsconfig.json': json({ extends: '../config/base' }),
        },
      },
    );

    expect(imported(rows)).toEqual([fileRow('app/src/main.ts', 'shared/lib.ts')]);
    expect(unresolved).toEqual([]);
  });

  it('takes the settings of the referenced configuration that covers the file', async () => {
    const alias = (folder: string) => ({ baseUrl: '.', paths: { '@/*': [`${folder}/*`] } });
    const { rows } = await resolve(
      [
        target('src/lib.ts'),
        target('tools/lib.ts'),
        caller('@/lib', 'src/main.ts'),
        caller('@/lib', 'tools/build.ts'),
      ],
      ['.'],
      {
        configs: {
          'tsconfig.json': json({
            files: [],
            references: [{ path: './tsconfig.node.json' }, { path: './tsconfig.app.json' }],
          }),
          'tsconfig.app.json': json({ compilerOptions: alias('src'), include: ['src'] }),
          'tsconfig.node.json': json({
            compilerOptions: alias('tools'),
            include: ['tools/**/*.ts'],
          }),
        },
      },
    );

    expect(imported(rows)).toEqual([
      fileRow('src/main.ts', 'src/lib.ts'),
      fileRow('tools/build.ts', 'tools/lib.ts'),
    ]);
  });

  it('looks up a bare name from `baseUrl`', async () => {
    const { rows } = await resolve([target('src/lib/money.ts'), caller('lib/money')], ['.'], {
      configs: { 'jsconfig.json': json({ compilerOptions: { baseUrl: 'src' } }) },
    });

    expect(imported(rows)).toEqual([fileRow('main.ts', 'src/lib/money.ts')]);
  });

  it.each([
    ['with `main`', '@shop/a', { main: './lib/start.js' }, 'a/lib/start.ts'],
    ['with no `main`', '@shop/a', {}, 'a/index.ts'],
    ['for a file in it', '@shop/a/lib/start', {}, 'a/lib/start.ts'],
    ['with `exports` as text', '@shop/a', { exports: './lib/start.ts' }, 'a/lib/start.ts'],
    [
      'with `exports` by condition',
      '@shop/a',
      { main: './index.ts', exports: { '.': { types: './none.d.ts', import: './lib/start.ts' } } },
      'a/lib/start.ts',
    ],
    [
      'with a subpath of `exports`',
      '@shop/a/go',
      { exports: { './go': './lib/start.ts' } },
      'a/lib/start.ts',
    ],
    [
      'with a pattern of `exports`',
      '@shop/a/x/start',
      { exports: { './x/*': './lib/*.ts' } },
      'a/lib/start.ts',
    ],
  ])('follows a package of the repository %s', async (_, specifier, manifest, found) => {
    const { rows, unresolved } = await resolve(
      [target('a/index.ts'), target('a/lib/start.ts'), caller(specifier)],
      ['.', 'a'],
      { configs: { 'a/package.json': json({ name: '@shop/a', ...manifest }) } },
    );

    expect(imported(rows)).toEqual([fileRow('main.ts', found)]);
    expect(unresolved).toEqual([]);
  });

  it('does not link two packages with one name', async () => {
    const { rows, unresolved } = await resolve(
      [target('a/index.ts'), target('b/index.ts'), caller('dup')],
      ['.', 'a', 'b'],
      { configs: { 'a/package.json': '{"name":"dup"}', 'b/package.json': '{"name":"dup"}' } },
    );

    expect(rows).toEqual([]);
    expect(unresolved).toEqual([
      "ambiguous | main.ts|file|main.ts @ 1:import { f } from 'dup' | a/index.ts|file|index.ts | b/index.ts|file|index.ts",
    ]);
  });

  it('keeps a package of the repository that has no such file from being external', async () => {
    const { rows, unresolved } = await resolve([caller('a')], ['.', 'a'], {
      configs: {
        'package.json': json({ dependencies: { a: 'workspace:*' } }),
        'a/package.json': json({ name: 'a', main: 'dist/index.js' }),
      },
    });

    expect(rows).toEqual([]);
    expect(unresolved).toEqual([
      "module-not-found | main.ts|file|main.ts @ 1:import { f } from 'a'",
    ]);
  });

  it.each(['fs', 'node:test', 'fs/promises', 'express', '@scope/lib/sub', 'vitest'])(
    'takes `%s` as external',
    async (specifier) => {
      const { rows, unresolved } = await resolve([caller(specifier, 'web/src/main.ts')], ['.'], {
        configs: {
          'package.json': json({ devDependencies: { vitest: '1' } }),
          'web/package.json': json({ dependencies: { express: '4', '@scope/lib': '1' } }),
        },
      });

      expect(rows).toEqual([]);
      expect(unresolved).toEqual([]);
    },
  );

  it('gives nothing for a file that is not a script', async () => {
    const { rows, unresolved } = await resolve(
      [file('main.ts', "import data from './data.json';\nimport './app.css';\n")],
      ['.'],
      { others: ['data.json', 'app.css'] },
    );

    expect(rows).toEqual([]);
    expect(unresolved).toEqual([]);
  });

  it('reports what it cannot resolve and links nothing', async () => {
    const { rows, unresolved } = await resolve(
      [
        target('src/lib.ts'),
        file('vite.config.js', "export default { resolve: { alias: { '@': '/src' } } };\n"),
        file(
          'main.js',
          lines(
            "import { f } from '@/lib';",
            "import { g } from './missing';",
            "import h from 'unlisted';",
            'export function load(name) { return require(name); }',
          ),
        ),
      ],
      ['.'],
      { configs: { 'package.json': json({ dependencies: {} }) } },
    );

    expect(rows).toEqual([]);
    expect(unresolved).toEqual([
      'computed-module | main.js|file|main.js @ 4:require(name)',
      "module-not-found | main.js|file|main.js @ 1:import { f } from '@/lib'",
      "module-not-found | main.js|file|main.js @ 2:import { g } from './missing'",
      "module-not-found | main.js|file|main.js @ 3:import h from 'unlisted'",
    ]);
  });
});

describe('a configuration that cannot be read', () => {
  it('is a limitation with its path, and the rest is used', async () => {
    const { rows, output } = await resolve(
      [target('src/lib.ts'), caller('@/lib', 'src/main.ts')],
      ['.'],
      {
        configs: {
          'tsconfig.json': json({
            extends: '@tsconfig/strictest/tsconfig.json',
            compilerOptions: { paths: { '@/*': ['./src/*'] } },
          }),
          'broken/tsconfig.json': '{ "compilerOptions": ',
          'broken/package.json': 'not JSON',
          'out/jsconfig.json': json({ extends: '../../elsewhere.json' }),
        },
      },
    );

    expect(imported(rows)).toEqual([fileRow('src/main.ts', 'src/lib.ts')]);
    expect(output.limitations.map((l) => `${l.code} ${l.path}`).sort()).toEqual([
      'CONFIG_NOT_READ broken/package.json',
      'CONFIG_NOT_READ broken/tsconfig.json',
      'CONFIG_NOT_READ out/jsconfig.json',
      'CONFIG_NOT_READ tsconfig.json',
    ]);
  });
});

describe('`IMPORTS` from the other forms', () => {
  it.each([
    ['`require`', 'main.js', "const lib = require('./lib');", "1:require('./lib')"],
    ['`export … from`', 'main.ts', "export { f } from './lib';", "1:export { f } from './lib'"],
    ['`export * from`', 'main.ts', "export * from './lib';", "1:export * from './lib'"],
    ['`import()`', 'main.js', "export const load = () => import('./lib');", "1:import('./lib')"],
    [
      '`import type`',
      'main.ts',
      "import type { F } from './lib';",
      "1:import type { F } from './lib'",
    ],
  ])('links the files for %s, with the statement as evidence', async (_, path, text, at) => {
    const { rows } = await resolve([
      file('lib.ts', 'export function f() {}\nexport type F = number;\n'),
      file(path, `${text}\n`),
    ]);

    expect(rows.filter((row) => row.startsWith('IMPORTS'))).toEqual([
      `IMPORTS ${path}|file|${path} -> lib.ts|file|lib.ts import @ ${at}`,
    ]);
  });
});

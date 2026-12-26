import { SourceFileSchema } from '@cs/contracts';
import { afterAll, describe, expect, it } from 'vitest';
import type { Limits } from '../../src/git/skip.ts';
import { assembleIndex, readSnapshot, type SnapshotResult } from '../../src/index.ts';
import { createRepo, type TestEntry, type TestRepo } from '../helpers/git-repo.ts';

// F02 AC12, the invalid UTF-8 `tsconfig.json` of AC10, and AC13. Worked out by hand.

const repos: TestRepo[] = [];

async function snapshotOf(
  files: Record<string, TestEntry>,
  limits: Partial<Limits> = {},
): Promise<SnapshotResult> {
  const repo = createRepo();
  repos.push(repo);
  return readSnapshot(repo.path, repo.commit('main', files), limits);
}

afterAll(() => {
  for (const repo of repos) repo.remove();
});

const carried = (snapshot: SnapshotResult) => snapshot.configFiles.map((file) => file.path);

const limitations = (snapshot: SnapshotResult) =>
  snapshot.limitations.map((found) => [found.code, found.path]).sort();

const json = (value: unknown) => JSON.stringify(value);
const extending = (...targets: string[]) => json({ extends: targets });
const referring = (...paths: string[]) => json({ references: paths.map((path) => ({ path })) });

describe('the files that are carried (AC12)', { timeout: 60_000 }, () => {
  it('holds each config name and each target once, with its text, sorted', async () => {
    const files: Record<string, string> = {
      'package.json': '{}',
      'tsconfig.json': json({
        extends: './base',
        references: [{ path: './pkg' }, { path: './configs/build.json' }],
      }),
      'tsconfig.app.json': extending('./configs/a.json', './configs/b'),
      'jsconfig.json': json({ extends: './base.json' }),
      'base.json': '{}',
      // `a` and `c` extend each other.
      'configs/a.json': extending('./c.json'),
      'configs/c.json': extending('./a.json'),
      'configs/b.json': '{}',
      // `build.json` and `pkg/tsconfig.json` refer to each other.
      'configs/build.json': referring('../pkg'),
      'pkg/tsconfig.json': json({
        extends: '../shared/exact',
        references: [{ path: '../configs/build.json' }],
      }),
      // As written comes before `.json` added.
      'shared/exact': '{}',
      'shared/exact.json': '{}',
      'other.json': '{}',
      'a.js': '',
    };

    const snapshot = await snapshotOf(files);

    expect(snapshot.configFiles).toEqual(
      [
        'base.json',
        'configs/a.json',
        'configs/b.json',
        'configs/build.json',
        'configs/c.json',
        'jsconfig.json',
        'package.json',
        'pkg/tsconfig.json',
        'shared/exact',
        'tsconfig.app.json',
        'tsconfig.json',
      ].map((path) => ({ path, text: files[path] })),
    );
    expect(snapshot.limitations).toEqual([]);
  });

  it('follows nothing that is a package name, outside the repository or not to be read', async () => {
    const snapshot = await snapshotOf({
      'tsconfig.json': json({
        extends: [
          '@tsconfig/node20/tsconfig.json',
          'bare.json',
          '/absolute.json',
          '../above.json',
          './a/../../above.json',
          './untracked',
          './node_modules/x/base.json',
          './linked.json',
          './dist/base.json',
          7,
        ],
        references: [
          { path: '/absolute.json' },
          { path: '\\absolute.json' },
          { path: 'C:/absolute.json' },
          { path: '../above.json' },
          { path: 'a/../../above.json' },
          { path: '..' },
          { path: '' },
          { path: 7 },
          null,
        ],
      }),
      'bare.json': '{}',
      'absolute.json': '{}',
      'above.json': '{}',
      'node_modules/x/base.json': '{}',
      'linked.json': { symlink: 'bare.json' },
      'dist/base.json': '{}',
    });

    expect(carried(snapshot)).toEqual(['tsconfig.json']);
    expect(limitations(snapshot)).toEqual([['NO_SUPPORTED_FILES', undefined]]);
  });

  it('follows a references path from the folder of its file, however it is written', async () => {
    const large = json({ compilerOptions: { outDir: 'x'.repeat(200) } });
    const snapshot = await snapshotOf(
      {
        'tsconfig.json': referring('packages/shared', 'configs/build.json'),
        'configs/build.json': '{}',
        'app/tsconfig.json': referring('build.json', 'nested/deep.json'),
        'app/build.json': '{}',
        'app/nested/deep.json': '{}',
        // A decoy: `build.json` above is the one beside `app/tsconfig.json`.
        'build.json': '{}',
        // A folder means its `tsconfig.json`, which is carried by its name. Its size shows that it
        // was reached.
        'packages/shared/tsconfig.json': large,
        'big/tsconfig.json': large,
        'big/child/tsconfig.json': referring('..'),
        'a.js': '',
      },
      { maxFileBytes: 100 },
    );

    expect(carried(snapshot)).toEqual([
      'app/build.json',
      'app/nested/deep.json',
      'app/tsconfig.json',
      'big/child/tsconfig.json',
      'configs/build.json',
      'tsconfig.json',
    ]);
    expect(limitations(snapshot)).toEqual([
      ['CONFIG_NOT_READ', 'big/tsconfig.json'],
      ['CONFIG_NOT_READ', 'packages/shared/tsconfig.json'],
      ['FILE_TOO_LARGE', 'big/tsconfig.json'],
      ['FILE_TOO_LARGE', 'packages/shared/tsconfig.json'],
    ]);
  });

  it('follows a references path written with backslashes', async () => {
    const snapshot = await snapshotOf({
      'app/tsconfig.json': referring('.\\configs\\lib.json', '..\\shared'),
      'app/configs/lib.json': '{}',
      'shared/tsconfig.json': referring('.\\more.json'),
      'shared/more.json': '{}',
      // Absolute, or out of the repository, also with backslashes.
      'tsconfig.json': referring('\\absolute.json', '..\\above.json'),
      'absolute.json': '{}',
      'above.json': '{}',
      'a.js': '',
    });

    expect(carried(snapshot)).toEqual([
      'app/configs/lib.json',
      'app/tsconfig.json',
      'shared/more.json',
      'shared/tsconfig.json',
      'tsconfig.json',
    ]);
    expect(snapshot.limitations).toEqual([]);
  });

  it('follows an extends written with backslashes', async () => {
    const snapshot = await snapshotOf({
      'app/tsconfig.json': extending('.\\configs\\lib', '..\\shared\\base.json'),
      'app/configs/lib.json': '{}',
      'shared/base.json': '{}',
      // Out of the repository, absolute, or a package name, also with backslashes.
      'tsconfig.json': extending('..\\above.json', '\\absolute.json', 'pkg\\base.json'),
      'above.json': '{}',
      'absolute.json': '{}',
      'pkg/base.json': '{}',
      'a.js': '',
    });

    expect(carried(snapshot)).toEqual([
      'app/configs/lib.json',
      'app/tsconfig.json',
      'shared/base.json',
      'tsconfig.json',
    ]);
    expect(snapshot.limitations).toEqual([]);
  });

  it('reports a target that is too large', async () => {
    const large = json({ compilerOptions: { outDir: 'x'.repeat(200) } });
    const snapshot = await snapshotOf(
      {
        'tsconfig.json': extending('./big.json', './tsconfig.big.json'),
        'tsconfig.app.json': extending('./big.json'),
        'big.json': large,
        'tsconfig.big.json': large,
        'a.js': '',
      },
      { maxFileBytes: 100 },
    );

    expect(carried(snapshot)).toEqual(['tsconfig.app.json', 'tsconfig.json']);
    expect(limitations(snapshot)).toEqual([
      ['CONFIG_NOT_READ', 'big.json'],
      ['CONFIG_NOT_READ', 'tsconfig.big.json'],
      ['FILE_TOO_LARGE', 'tsconfig.big.json'],
    ]);
  });

  it('follows a chain to a depth of 10 from the first file', async () => {
    const chain = Object.fromEntries(
      Array.from({ length: 11 }, (_, index) => [
        `c${index + 1}.json`,
        index === 10 ? '{}' : extending(`./c${index + 2}.json`),
      ]),
    );
    const snapshot = await snapshotOf({
      'tsconfig.json': extending('./c1.json'),
      ...chain,
      'a.js': '',
    });

    expect(carried(snapshot)).toEqual(
      ['tsconfig.json', ...Array.from({ length: 10 }, (_, index) => `c${index + 1}.json`)].sort(),
    );
    expect(limitations(snapshot)).toEqual([['CONFIG_NOT_READ', 'c11.json']]);
  });

  it('reads comments and trailing commas, and carries what is not JSON', async () => {
    const snapshot = await snapshotOf({
      'tsconfig.json': '// loose\n{ "extends": "./base.json", /* , */ }',
      'base.json': '{}',
      'tsconfig.bad.json': '{ "extends": "./unseen.json" ',
      'tsconfig.app.json': extending('./broken.json'),
      'broken.json': '{',
      'unseen.json': '{}',
      'a.js': '',
    });

    expect(carried(snapshot)).toEqual([
      'base.json',
      'broken.json',
      'tsconfig.app.json',
      'tsconfig.bad.json',
      'tsconfig.json',
    ]);
    expect(limitations(snapshot)).toEqual([
      ['CONFIG_NOT_READ', 'broken.json'],
      ['CONFIG_NOT_READ', 'tsconfig.bad.json'],
    ]);
  });

  // Only the manifests are reported elsewhere, so a name that merely ends the same is not one.
  it('reports each file that is not JSON, whatever its name ends with', async () => {
    const snapshot = await snapshotOf({
      'tsconfig.package.json': '{ "extends": "./unseen" ',
      'tsconfig.json': extending('./my-package.json'),
      'my-package.json': '{',
      'app/package.json': '{',
      'a.js': '',
    });

    expect(limitations(snapshot)).toEqual([
      ['CONFIG_NOT_READ', 'app/package.json'],
      ['CONFIG_NOT_READ', 'my-package.json'],
      ['CONFIG_NOT_READ', 'tsconfig.package.json'],
    ]);
  });

  it('reports a configuration file that is not UTF-8 once (AC10)', async () => {
    const invalid = (text: string) => Buffer.concat([Buffer.from(text), Buffer.from([0xff])]);
    const snapshot = await snapshotOf({
      'tsconfig.json': invalid('{ "extends": "./base.json" } //'),
      'package.json': invalid('{} //'),
      'base.json': invalid('{} //'),
      'a.js': invalid('//'),
    });

    expect(limitations(snapshot)).toEqual([
      ['INVALID_UTF8', 'a.js'],
      ['INVALID_UTF8', 'base.json'],
      ['INVALID_UTF8', 'package.json'],
      ['INVALID_UTF8', 'tsconfig.json'],
    ]);
    expect(snapshot.parsable.map((file) => file.path)).toEqual(['a.js']);
  });
});

describe('the text of files (AC13)', { timeout: 60_000 }, () => {
  it('is in no SourceFile and not in the index', async () => {
    const marker = (name: string) => `UNIQUE-MARKER-${name}-7d1f0a93c2`;
    const comment = (name: string) => `// ${marker(name)}\n`;
    const files = {
      'package.json': json({ description: marker('package') }),
      'tsconfig.json': `${comment('tsconfig')}{ "extends": "./base.json" }`,
      'base.json': `${comment('base')}{}`,
      'src/a.ts': comment('script'),
      'src/a.css': `/* ${marker('style')} */`,
      'src/a.html': `<!-- ${marker('markup')} -->`,
      'README.md': marker('readme'),
    };
    const snapshot = await snapshotOf(files);
    const index = assembleIndex({
      snapshot,
      parse: { entities: [], limitations: [], records: undefined },
      resolvers: [],
    });

    for (const file of snapshot.files) {
      SourceFileSchema.parse(file);
      expect(json(file), file.path).not.toContain('UNIQUE-MARKER');
    }
    expect(snapshot.parsable).toHaveLength(3);
    expect(snapshot.configFiles).toHaveLength(3);
    expect(index.files).toHaveLength(7);
    expect(json(index)).not.toContain('UNIQUE-MARKER');
  });
});

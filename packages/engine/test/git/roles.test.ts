import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readSnapshot, type SnapshotResult } from '../../src/index.ts';
import { createRepo, type TestEntry, type TestRepo } from '../helpers/git-repo.ts';

// F02 AC5 to AC7: the role, layer and evidence of a file. Every expected value is worked out by hand.

const repos: TestRepo[] = [];

async function snapshotOf(files: Record<string, TestEntry>): Promise<SnapshotResult> {
  const repo = createRepo();
  repos.push(repo);
  return readSnapshot(repo.path, repo.commit('main', files));
}

afterAll(() => {
  for (const repo of repos) repo.remove();
});

const manifest = (name: string, ...dependencies: string[]) =>
  JSON.stringify({ name, dependencies: Object.fromEntries(dependencies.map((d) => [d, '1'])) });

const imports = (...modules: string[]) => modules.map((name) => `import '${name}';\n`).join('');

/** A path, its text, and the expected role, layer of a parsable file, and evidence. */
type Row = [
  path: string,
  text: string,
  role: string,
  layer: string | undefined,
  evidence: string[],
];

function describeRows(title: string, manifests: Record<string, string>, rows: Row[]) {
  describe(title, { timeout: 60_000 }, () => {
    let snapshot: SnapshotResult;

    beforeAll(async () => {
      snapshot = await snapshotOf({
        ...manifests,
        ...Object.fromEntries(rows.map(([path, text]) => [path, text])),
      });
    });

    it.each(rows)('%s', (path, _text, role, layer, roleEvidence) => {
      const file = snapshot.files.find((found) => found.path === path);
      expect({ role: file?.role, roleEvidence: file?.roleEvidence }).toEqual({
        role,
        roleEvidence,
      });
      expect(snapshot.parsable.find((found) => found.path === path)?.layer).toBe(layer);
    });
  });
}

const sides = {
  'rx/package.json': manifest('rx', 'react'),
  'ex/package.json': manifest('ex', 'express'),
  'two/package.json': manifest('two', 'react', 'express'),
  'none/package.json': manifest('none', 'lodash'),
};

// The rows of the table in AC5. `plain/` has no manifest.
describeRows('the table of AC5', sides, [
  ['cfg/package.json', '{}', 'config', undefined, ['filename:package.json']],
  ['cfg/tsconfig.app.json', '{}', 'config', undefined, ['filename:tsconfig.app.json']],
  ['plain/a.ts', imports('react', 'vitest'), 'test', 'test', ['import:vitest']],
  ['plain/a.spec.ts', imports('express'), 'test', 'test', ['filename:*.spec.*']],
  [
    'plain/both.ts',
    imports('react', 'express'),
    'unclassified',
    'unclassified',
    ['import:react', 'import:express'],
  ],
  [
    'plain/model.ts',
    "import { model } from 'mongoose';\nmodel('A', {});",
    'mongoose-model',
    'server',
    ['import:mongoose', 'calls:model'],
  ],
  ['plain/app.ts', imports('express'), 'express-server', 'server', ['import:express']],
  [
    'plain/nav.ts',
    imports('react-router-dom/x'),
    'react-client',
    'client',
    ['import:react-router-dom'],
  ],
  ['rx/a.ts', 'export {};', 'react-client', 'client', ['dependency:react@rx']],
  ['ex/a.ts', 'export {};', 'express-server', 'server', ['dependency:express@ex']],
  [
    'two/a.ts',
    'export {};',
    'unclassified',
    'unclassified',
    ['dependency:express@two', 'dependency:react@two'],
  ],
  ['none/a.ts', 'export {};', 'unclassified', 'unclassified', []],
  ['rx/server.ts', imports('express'), 'express-server', 'server', ['import:express']],
  ['rx/page.html', '<p></p>', 'browser-markup', 'client', ['dependency:react@rx']],
  ['rx/style.css', 'a {}', 'browser-style', 'client', ['dependency:react@rx']],
  ['ex/page.html', '<p></p>', 'unclassified', 'unclassified', ['dependency:express@ex']],
  ['ex/style.css', 'a {}', 'unclassified', 'unclassified', ['dependency:express@ex']],
  ['rx/data.json', '{}', 'unclassified', undefined, []],
  ['rx/notes.md', '# x', 'unclassified', undefined, []],
  ['rx/tool.mjs', imports('react'), 'unclassified', undefined, []],
]);

describeRows('what counts as an import', {}, [
  [
    'a.js',
    "const e = require('express');\nrequire('mongodb/lib/x');\nrequire('express');",
    'express-server',
    'server',
    ['import:express', 'import:mongodb'],
  ],
  [
    'b.js',
    "export const load = () => import('react-dom');",
    'react-client',
    'client',
    ['import:react-dom'],
  ],
  [
    'c.ts',
    "export * from '@reduxjs/toolkit/query';",
    'react-client',
    'client',
    ['import:@reduxjs/toolkit'],
  ],
  [
    'd.ts',
    "import type { Request } from 'express';",
    'express-server',
    'server',
    ['import:express'],
  ],
  [
    'e.tsx',
    `\uFEFF${imports('react')}export const a = <p>a & b</p>;`,
    'react-client',
    'client',
    ['import:react'],
  ],
  ['f.ts', `${imports('react')}const = ;`, 'react-client', 'client', ['import:react']],
  // Near misses: relative paths, names that only look alike, and a name that is not a literal.
  [
    'g.js',
    `${imports('./react', '../express', '/mongoose', 'reactive', '@reduxjs/other', 'express-x')}require(react);`,
    'unclassified',
    'unclassified',
    [],
  ],
  [
    'h.ts',
    imports('@testing-library/dom/x', 'react', 'node:test'),
    'test',
    'test',
    ['import:@testing-library/dom', 'import:node:test'],
  ],
  [
    'i.test.js',
    imports('@playwright/test'),
    'test',
    'test',
    ['import:@playwright/test', 'filename:*.test.*'],
  ],
  ['j.test.css', 'a {}', 'test', 'test', ['filename:*.test.*']],
  ['data.test.json', '{}', 'unclassified', undefined, []],
  ['latest.js', 'export {};', 'unclassified', 'unclassified', []],
]);

describeRows('the Mongoose signals', {}, [
  [
    'a.ts',
    "import mongoose from 'mongoose';\nconst s = new mongoose.Schema<T>({});\nmongoose.model<T>('A', s);",
    'mongoose-model',
    'server',
    ['import:mongoose', 'calls:model', 'constructs:Schema'],
  ],
  [
    'b.js',
    "const { Schema } = require('mongoose');\nrequire('express');\nnew Schema({});",
    'mongoose-model',
    'server',
    ['import:mongoose', 'constructs:Schema'],
  ],
  // Without an import of `mongoose` the names mean nothing.
  [
    'c.js',
    "import { model } from './m';\nmodel('A', new Schema({}));",
    'unclassified',
    'unclassified',
    [],
  ],
  [
    'd.js',
    "require('express');\nmodel('A');\nnew Schema();",
    'express-server',
    'server',
    ['import:express'],
  ],
  // Neither a call of `Schema` nor another name is a signal.
  [
    'e.js',
    "require('mongoose');\nSchema();\nnew Model();\nremodel();\nmodel.find();",
    'express-server',
    'server',
    ['import:mongoose'],
  ],
  // Test wins over the signals.
  ['f.test.js', "require('mongoose').model('A');", 'test', 'test', ['filename:*.test.*']],
]);

// What a manifest says about tests decides nothing, and a file follows its own import.
describeRows(
  'imports before dependencies',
  {
    'rx/package.json': manifest('rx', 'react', 'react-dom', 'vitest'),
    'ex/package.json': manifest('ex', 'mongodb', 'express', 'jest'),
  },
  [
    [
      'rx/a.js',
      imports('./b'),
      'react-client',
      'client',
      ['dependency:react-dom@rx', 'dependency:react@rx'],
    ],
    ['ex/a.js', '', 'express-server', 'server', ['dependency:express@ex', 'dependency:mongodb@ex']],
    ['ex/view.js', imports('react'), 'react-client', 'client', ['import:react']],
  ],
);

// F02 AC6: `both` is used by a client and a server package, once by workspace and once by version.
describeRows(
  'shared modules (AC6)',
  {
    'client/package.json': JSON.stringify({
      dependencies: { react: '19', one: '1', both: 'workspace:*', ranged: '^1.0.0' },
    }),
    'server/package.json': JSON.stringify({
      dependencies: { express: '5', both: 'workspace:*', ranged: '~1.2.0', twin: '1', only: '1' },
    }),
    'other/package.json': manifest('other', 'react', 'twin'),
    'lib/nobody/package.json': manifest('nobody'),
    'lib/one/package.json': manifest('one'),
    'lib/both/package.json': manifest('both'),
    'lib/ranged/package.json': manifest('ranged'),
    'lib/twin-a/package.json': manifest('twin'),
    'lib/twin-b/package.json': manifest('twin'),
    'lib/unnamed/package.json': '{}',
    'lib/only/package.json': manifest('only'),
  },
  [
    ['lib/nobody/a.ts', '', 'unclassified', 'unclassified', []],
    ['lib/one/a.ts', '', 'unclassified', 'unclassified', []],
    // Used by the server package alone.
    ['lib/only/a.ts', '', 'unclassified', 'unclassified', []],
    ['lib/both/a.ts', '', 'shared-module', 'shared', ['consumers:client,server']],
    ['lib/both/a.html', '', 'shared-module', 'shared', ['consumers:client,server']],
    ['lib/both/a.css', '', 'shared-module', 'shared', ['consumers:client,server']],
    ['lib/both/own.ts', imports('react'), 'react-client', 'client', ['import:react']],
    ['lib/both/a.json', '{}', 'unclassified', undefined, []],
    ['lib/ranged/a.js', '', 'shared-module', 'shared', ['consumers:client,server']],
    ['lib/twin-a/a.ts', '', 'unclassified', 'unclassified', []],
    ['lib/twin-b/a.ts', '', 'unclassified', 'unclassified', []],
    ['lib/unnamed/a.ts', '', 'unclassified', 'unclassified', []],
  ],
);

// F02 AC7: a folder name is a hint and never a role.
const folderRows = (...dependencies: string[]): Row[] =>
  ['client', 'server', 'shared', 'test'].flatMap((folder) =>
    ['a.ts', 'a.html', 'a.css'].map(
      (name): Row => [
        `${folder}/${name}`,
        '',
        'unclassified',
        'unclassified',
        [...dependencies, `hint:folder:${folder}`],
      ],
    ),
  );

describeRows('folder names without a manifest (AC7)', {}, folderRows());

describeRows(
  'folder names in a package of both sides (AC7)',
  { 'package.json': manifest('app', 'react', 'express') },
  folderRows('dependency:express@.', 'dependency:react@.'),
);

describeRows('hints', {}, [
  [
    'common/tests/__tests__/common/a.json',
    '{}',
    'unclassified',
    undefined,
    ['hint:folder:common', 'hint:folder:tests', 'hint:folder:__tests__'],
  ],
  // Only a whole folder name counts, as written.
  ['Shared/servers/test.js', '', 'unclassified', 'unclassified', []],
  [
    'server/package.json',
    '{}',
    'config',
    undefined,
    ['filename:package.json', 'hint:folder:server'],
  ],
  // A skipped file has no evidence.
  ['client/node_modules/a.js', imports('react'), 'unclassified', undefined, []],
]);

// F09 AC8: the same folder with and without Jest. A name or an import stays the evidence.
describeRows(
  'test files that only their framework shows (F09 AC8)',
  {
    'server/package.json': manifest('server', 'express', 'jest'),
    'api/package.json': manifest('api', 'express'),
    'web/package.json': manifest('web', 'react', 'vitest'),
  },
  [
    [
      'server/__tests__/order.js',
      imports('express'),
      'test',
      'test',
      ['test-file:jest', 'hint:folder:server', 'hint:folder:__tests__'],
    ],
    ['server/spec.ts', '', 'test', 'test', ['test-file:jest', 'hint:folder:server']],
    [
      'server/__tests__/named.test.js',
      '',
      'test',
      'test',
      ['filename:*.test.*', 'hint:folder:server', 'hint:folder:__tests__'],
    ],
    [
      'api/__tests__/order.js',
      '',
      'express-server',
      'server',
      ['dependency:express@api', 'hint:folder:__tests__'],
    ],
    [
      'web/__tests__/order.js',
      '',
      'react-client',
      'client',
      ['dependency:react@web', 'hint:folder:__tests__'],
    ],
  ],
);

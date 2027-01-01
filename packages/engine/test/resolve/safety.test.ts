import fs, { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve as resolvePath, sep } from 'node:path';
import {
  DependencySchema,
  LimitationSchema,
  type SourceFile,
  UnresolvedReferenceSchema,
} from '@cs/contracts';
import ts from 'typescript';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { type ParseFile, parseSources } from '../../src/index.ts';
import { assembleIndex } from '../../src/pipelines/assemble-index.ts';
import { resolveScripts } from '../../src/resolve/resolve-scripts.ts';
import type { ConfigFile } from '../../src/resolve/types.ts';
import { commitSha, file } from './helpers.ts';

// F04 T8: nothing of the repository is run or read from disk (AC15), and the output does not depend
// on the order of the input and holds no source text (AC16).

const lines = (...text: string[]) => `${text.join('\n')}\n`;

const sourceFile = (path: string): SourceFile => ({
  path,
  package: '.',
  fileType: path.split('.').pop() ?? '',
  role: 'source',
  roleEvidence: [],
  contentHash: path,
});

/** The index that the parser and the JavaScript and TypeScript resolver give. */
async function index(files: ParseFile[], configs: ConfigFile[]) {
  const packages = [{ folder: '.', layer: 'unclassified' as const }];
  const parsed = await parseSources({ commitSha, packages, files });
  const tree = [...files, ...configs].map((each) => sourceFile(each.path));
  const output = resolveScripts({
    commitSha,
    files: tree,
    parsable: files,
    packages,
    configs,
    parsed,
  });
  const assembled = assembleIndex({
    snapshot: {
      commitSha,
      files: tree,
      parsable: files,
      packages: [],
      testFiles: [],
      configFiles: configs,
      limitations: [],
    },
    parse: { entities: parsed.entities, limitations: parsed.limitations, files: parsed.files },
    resolvers: [output],
  });
  return { output, assembled, json: JSON.stringify(assembled) };
}

describe('nothing of the repository is executed or read from disk (AC15)', () => {
  const start = process.cwd();
  let folder = '';
  let empty = '';
  let filled = '';
  let marker = '';

  /** Code that leaves a file behind when it is run. */
  const writesMarker = () =>
    `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'run');\n`;

  beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), 'cs-f04-'));
    marker = join(folder, 'marker');
    empty = join(folder, 'empty');
    filled = join(folder, 'filled');
    mkdirSync(empty);
    // What a resolver that looked at the working directory would find.
    const installed = join(filled, 'node_modules', 'left');
    mkdirSync(installed, { recursive: true });
    writeFileSync(join(installed, 'package.json'), '{"name":"left","types":"index.d.ts"}');
    writeFileSync(join(installed, 'index.js'), writesMarker());
    writeFileSync(join(installed, 'index.d.ts'), 'export declare class Pad { pad(): void }\n');
    writeFileSync(join(filled, 'local.js'), 'export function local() {}\n');
    writeFileSync(join(filled, 'tsconfig.json'), '{"compilerOptions":{"baseUrl":"."}}');
  });

  afterAll(() => {
    process.chdir(start);
    rmSync(folder, { recursive: true, force: true });
  });

  it('gives the same output in a directory that holds what is imported, and runs nothing', async () => {
    const files = [
      file('vite.config.js', `${writesMarker()}export default {};\n`),
      file('babel.config.js', writesMarker()),
      file(
        'main.ts',
        lines(
          '/// <reference types="left" />',
          '/// <reference path="./node_modules/left/index.d.ts" />',
          "import { Pad } from 'left';",
          "import { local } from './local';",
          'new Pad().pad(); local();',
          writesMarker(),
        ),
      ),
    ];
    const script = `node -e "require('fs').writeFileSync(${JSON.stringify(marker)}, 'run')"`;
    const configs = [
      {
        path: 'package.json',
        text: JSON.stringify({ scripts: { prepare: script, postinstall: script } }),
      },
      {
        path: 'tsconfig.json',
        text: '{"compilerOptions":{"plugins":[{"name":"left"}],"types":["left"]}}',
      },
    ];

    process.chdir(empty);
    const first = await index(files, configs);
    process.chdir(filled);
    const second = await index(files, configs);

    expect(second.json).toBe(first.json);
    // Nothing lists the package and no file is called `local`, whatever the disk holds.
    expect(first.assembled.unresolvedReferences.map((u) => u.reason)).toEqual([
      'module-not-found',
      'module-not-found',
    ]);
    expect(existsSync(marker)).toBe(false);
  });
});

/** Every path under the folder that the compiler sees which `run` asks the disk about. */
async function askedOfDisk(run: () => unknown): Promise<string[]> {
  // The repository is given this folder in memory; nothing of it is on disk.
  const repo = `${resolvePath('/repo')}${sep}`;
  const asked: string[] = [];
  const spies = (
    ['existsSync', 'openSync', 'readdirSync', 'readFileSync', 'statSync'] as const
  ).map((name) => {
    const original = fs[name] as (...args: unknown[]) => unknown;
    return vi.spyOn(fs, name).mockImplementation(((...args: unknown[]) => {
      if (resolvePath(String(args[0])).startsWith(repo)) asked.push(String(args[0]));
      return original(...args);
    }) as never);
  });
  try {
    await run();
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
  return asked;
}

describe('the compiler and the disk (AC15)', () => {
  it('is watched: what the compiler asks of the disk is seen', async () => {
    const asked = await askedOfDisk(() => ts.sys.fileExists('/repo/seen.ts'));

    expect(asked.length).toBeGreaterThan(0);
  });

  it('asks nothing under `/repo/`, for what is not among the given files', async () => {
    const files = [
      file(
        'main.ts',
        lines(
          '/// <reference path="./gone.d.ts" />',
          '/// <reference types="missing" />',
          "import { a } from './absent';",
          "import b from 'unlisted';",
          "const c = require('./other');",
          'a(); b(); c();',
        ),
      ),
    ];

    const asked = await askedOfDisk(() => index(files, []));

    expect(asked).toEqual([]);
  });
});

describe('the output (AC16)', () => {
  const secret = 'do-not-copy-this';
  const long = 'x'.repeat(300);
  const files = [
    // One global declared twice: which the compiler takes depends on the order of the files.
    file('a.d.ts', "declare var svc: import('./c').A;\n"),
    file('z.d.ts', "declare var svc: import('./c').B;\n"),
    file('c.ts', 'export class A { run() {} }\nexport class B { run() {} }\n'),
    file('one.ts', 'export function dup() {}\nexport function one() {}\n'),
    file('two.ts', 'export function dup() {}\n'),
    file('both.ts', lines("export * from './one';", "export * from './two';")),
    file(
      'main.ts',
      lines(
        "import { dup, gone, one } from './both';",
        "import { A, B } from './c';",
        "import { absent } from './absent';",
        `const hidden = '${secret}';`,
        `export function go(x: A | B, y) { one(); x.run(); svc.run(); y.run('${long}'); }`,
      ),
    ),
  ];
  const configs = [
    { path: 'package.json', text: `{"name":"app","description":"${secret}"}` },
    { path: 'tsconfig.json', text: `{ "${secret}": ` },
    { path: 'jsconfig.json', text: '{"compilerOptions":{"baseUrl":"."}}' },
  ];

  it('is byte-identical for the same input in another order', async () => {
    const first = await index(files, configs);
    const again = await index(files, configs);
    const reversed = await index([...files].reverse(), [...configs].reverse());

    expect(again.json).toBe(first.json);
    expect(reversed.json).toBe(first.json);
  });

  it('passes the contract schemas and holds no source text beyond the cut expression', async () => {
    const { output, assembled, json } = await index(files, configs);

    expect(output.dependencies.length).toBeGreaterThan(0);
    expect(output.unresolvedReferences.length).toBeGreaterThan(0);
    for (const each of output.dependencies) DependencySchema.parse(each);
    for (const each of output.unresolvedReferences) UnresolvedReferenceSchema.parse(each);
    for (const each of output.limitations) LimitationSchema.parse(each);

    expect(json).not.toContain(secret);
    expect(json).not.toContain(long);
    const cut = assembled.unresolvedReferences.filter((u) => u.expression.truncated);
    expect(cut.map((u) => u.expression.text.length)).toEqual([200]);
  });
});

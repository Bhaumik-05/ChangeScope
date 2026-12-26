import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// F05 AC15: files under packages/engine/src/graph/ import only the contracts and each other, no
// node: module, no network or database package, no app and no other engine folder. Biome enforces
// it; a scan of the import specifiers must give the same verdict on every case. Neither follows
// transitive imports.

const root = fileURLToPath(new URL('../../../', import.meta.url));
const biome = join(root, 'node_modules/@biomejs/biome/bin/biome');
const graphDir = join(root, 'packages/engine/src/graph');
const prefix = `lint-rule-tmp-${process.pid}-case-`;

/** Source text of one import in each form Biome or the scan must see. */
const forms = {
  import: (from: string) => `import * as used from '${from}';\n\nexport const value = used;\n`,
  're-export': (from: string) => `export * from '${from}';\n`,
  require: (from: string) => `const used = require('${from}');\n\nexport const value = used;\n`,
  'type import()': (from: string) => `export type Used = import('${from}').Thing;\n`,
} as const;
type Form = keyof typeof forms;

// --- the scan ---------------------------------------------------------------------------------

const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)(['"])([^'"\n]+)\1/g;

export function importSpecifiers(source: string): string[] {
  return [...source.matchAll(SPECIFIER)].map((m) => m[2] as string);
}

const NODE_BUILTINS = [
  'fs',
  'path',
  'child_process',
  'http',
  'https',
  'net',
  'os',
  'worker_threads',
];
const NETWORK_AND_DATABASE = [
  'pg',
  'neo4j-driver',
  'ioredis',
  'redis',
  'bullmq',
  'mongoose',
  'mongodb',
  'axios',
  'undici',
  'node-fetch',
];

function isPackage(specifier: string, names: readonly string[]): boolean {
  return names.some((name) => specifier === name || specifier.startsWith(`${name}/`));
}

/** Why a file of `graph/` may not import `specifier`, or `undefined` when it may. */
export function violation(specifier: string): string | undefined {
  if (specifier.startsWith('node:') || isPackage(specifier, NODE_BUILTINS)) return 'a node module';
  if (isPackage(specifier, NETWORK_AND_DATABASE)) return 'a network or database package';
  if (specifier.split('/').includes('..')) return 'a folder outside graph/';
  if (specifier.startsWith('@cs/') && specifier !== '@cs/contracts')
    return 'a package but the contracts';
  return undefined;
}

// --- the cases --------------------------------------------------------------------------------

// Every forbidden specifier is tried as a plain import. The first few are also tried in each form.
const forbidden = [
  'node:fs',
  'node:path',
  'node:child_process',
  'fs',
  'child_process',
  'pg',
  'neo4j-driver',
  'ioredis',
  'axios',
  'mongoose',
  '../git/resolve.ts',
  '../pipelines/index-repository.ts',
  '../resolve/anything.ts',
  '../../../../apps/runner/src/index.ts',
  '../../../fixtures-tools/src/index.ts',
  './../git/resolve.ts',
  './sub/../../git/resolve.ts',
  '..',
  '@cs/runner',
  '@cs/engine',
  '@cs/fixtures-tools',
  '@cs/fixtures-tools/src/index.ts',
] as const;
const inEveryForm = ['node:fs', 'pg', '../git/resolve.ts', '@cs/runner', '..'] as const;
const allowed = ['./other.ts', './sub/deep.ts', '@cs/contracts', 'zod'] as const;

// `require` is banned outright (noCommonJs), so it has no allowed case.
const allowedForms = (Object.keys(forms) as Form[]).filter((form) => form !== 'require');

// --- Biome on temporary files ----------------------------------------------------------------

let count = 0;
let createdFolder = false;

function lint(source: string) {
  count += 1;
  const file = `packages/engine/src/graph/${prefix}${count}.ts`;
  writeFileSync(join(root, file), source);
  const run = spawnSync(process.execPath, [biome, 'lint', file], { cwd: root, encoding: 'utf8' });
  return { status: run.status, output: `${run.stdout}${run.stderr}` };
}

describe('the scan of import specifiers', () => {
  it('finds the specifier in every form', () => {
    for (const [form, source] of Object.entries(forms)) {
      expect(importSpecifiers(source('./x.ts')), form).toEqual(['./x.ts']);
    }
    expect(importSpecifiers("import './side-effect.ts';\nexport { a } from '../b.ts';\n")).toEqual([
      './side-effect.ts',
      '../b.ts',
    ]);
  });

  it('gives a reason for every forbidden specifier and none for an allowed one', () => {
    for (const from of forbidden) expect(violation(from), from).toBeDefined();
    for (const from of allowed) expect(violation(from), from).toBeUndefined();
  });

  it('finds no violation in the files of graph/', () => {
    const files = existsSync(graphDir)
      ? readdirSync(graphDir, { recursive: true, encoding: 'utf8' }).filter(
          (f) => f.endsWith('.ts') && !f.includes(prefix.slice(0, 'lint-rule-tmp-'.length)),
        )
      : [];
    const found = files.flatMap((file) =>
      importSpecifiers(readFileSync(join(graphDir, file), 'utf8'))
        .filter((s) => violation(s) !== undefined)
        .map((s) => `${file}: ${s}`),
    );
    expect(found).toEqual([]);
  });
});

describe('the import rule for graph/ in Biome', () => {
  beforeAll(() => {
    createdFolder = !existsSync(graphDir);
    mkdirSync(graphDir, { recursive: true });
  });

  afterAll(() => {
    for (const name of readdirSync(graphDir)) {
      if (name.startsWith(prefix)) rmSync(join(graphDir, name), { force: true });
    }
    if (createdFolder && readdirSync(graphDir).length === 0) rmdirSync(graphDir);
  });

  describe.each(Object.keys(forms) as Form[])('%s', (form) => {
    const specifiers = form === 'import' ? forbidden : inEveryForm;

    it.each(specifiers)('may not use %s, and the scan agrees', (from) => {
      const source = forms[form](from);
      const result = lint(source);

      expect(result.output).toMatch(/noRestrictedImports|noCommonJs|no-forbidden-import-type/);
      expect(result.status).toBe(1);
      expect(importSpecifiers(source).some((s) => violation(s) !== undefined)).toBe(true);
    });
  });

  describe.each(allowedForms)('%s', (form) => {
    it.each(allowed)('may use %s, and the scan agrees', (from) => {
      const source = forms[form](from);
      const result = lint(source);

      expect(result.status, result.output).toBe(0);
      expect(importSpecifiers(source).some((s) => violation(s) !== undefined)).toBe(false);
    });
  });
});

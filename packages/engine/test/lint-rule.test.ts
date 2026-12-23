import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// AC6: the import rules of biome.json, tried on temporary files inside the real source folders.

const root = fileURLToPath(new URL('../../../', import.meta.url));
const biome = join(root, 'node_modules/@biomejs/biome/bin/biome');
const folder = `lint-rule-tmp-${process.pid}`;
const packages = ['engine', 'contracts'];

const forbidden = [
  // The engine uses only the contracts.
  ['engine', '@cs/runner'],
  ['engine', '@cs/runner/src/main.ts'],
  ['engine', '@cs/fixtures-tools'],
  ['engine', '@cs/fixtures-tools/src/index.ts'],
  ['engine', '../../../../apps/runner/src/index.ts'],
  ['engine', '../../../fixtures-tools/src/index.ts'],
  // A bare folder, with nothing after its name.
  ['engine', '../../../fixtures-tools'],
  ['engine', '../../../../apps'],
  ['engine', '../../../../apps/runner'],
  // The contracts use neither the engine nor an app.
  ['contracts', '@cs/engine'],
  ['contracts', '@cs/engine/src/index.ts'],
  ['contracts', '@cs/runner'],
  ['contracts', '../../../engine/src/index.ts'],
  ['contracts', '../../../../apps/runner/src/index.ts'],
  ['contracts', '../../../engine'],
  ['contracts', '../../../../apps'],
] as const;

const allowed = [
  ['engine', '@cs/contracts'],
  ['engine', 'node:path'],
  ['engine', './other.ts'],
  ['contracts', 'node:path'],
  ['contracts', './other.ts'],
] as const;

const forms = {
  import: (from: string) => `import * as used from '${from}';\n\nexport const value = used;\n`,
  're-export': (from: string) => `export * from '${from}';\n`,
  require: (from: string) => `const used = require('${from}');\n\nexport const value = used;\n`,
  'type import()': (from: string) => `export type Used = import('${from}').Thing;\n`,
};

// `require` is banned outright (noCommonJs), so it has no allowed case.
const allowedForms = Object.entries(forms).filter(([form]) => form !== 'require');

let count = 0;

function lint(pkg: string, source: string) {
  count += 1;
  const file = posix.join('packages', pkg, 'src', folder, `case-${count}.ts`);
  writeFileSync(join(root, file), source);
  const run = spawnSync(process.execPath, [biome, 'lint', file], { cwd: root, encoding: 'utf8' });
  return { status: run.status, output: `${run.stdout}${run.stderr}` };
}

describe('import rules', () => {
  beforeAll(() => {
    for (const pkg of packages) mkdirSync(join(root, 'packages', pkg, 'src', folder));
  });

  afterAll(() => {
    for (const pkg of packages) {
      rmSync(join(root, 'packages', pkg, 'src', folder), { recursive: true, force: true });
    }
  });

  describe.each(Object.entries(forms))('%s', (_form, source) => {
    it.each(forbidden)('%s may not use %s', (pkg, from) => {
      const result = lint(pkg, source(from));

      expect(result.output).toMatch(/noRestrictedImports|noCommonJs/);
      expect(result.status).toBe(1);
    });
  });

  describe.each(allowedForms)('%s', (_form, source) => {
    it.each(allowed)('%s may use %s', (pkg, from) => {
      const result = lint(pkg, source(from));

      expect(result.status, result.output).toBe(0);
    });
  });
});

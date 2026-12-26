import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EntitySchema, packageOf } from '@cs/contracts';
import { describe, expect, it } from 'vitest';
import { type ParseFile, type ParseInput, parseSources } from '../../src/index.ts';

const commitSha = 'a'.repeat(40);

function file(path: string, text: string, pkg = '.'): ParseFile {
  return { path, package: pkg, layer: 'unclassified', fileType: path.split('.').pop() ?? '', text };
}

const fixture = fileURLToPath(new URL('../../../../fixtures/mern-orders/', import.meta.url));
const expected = JSON.parse(readFileSync(join(fixture, 'expected.json'), 'utf8')) as Record<
  'base' | 'head',
  { entities: string[] }
>;
const folders = ['client', 'server', 'warehouse'];
const packages: ParseInput['packages'] = folders.map((folder) => ({
  folder,
  layer: 'unclassified',
}));

function read(revision: string): ParseFile[] {
  const root = join(fixture, revision);
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .map((path) => path.replaceAll('\\', '/'))
    .filter((path) => /\.(js|jsx|ts|tsx|html|css)$/.test(path))
    .map((path) => file(path, readFileSync(join(root, path), 'utf8'), packageOf(path, folders)));
}

describe('mern-orders (AC3)', () => {
  it.each(['base', 'head'] as const)('finds the expected entities of %s', async (revision) => {
    const result = await parseSources({ commitSha, packages, files: read(revision) });

    // Endpoints, schemas and models are found by F11; until then the last two are variables.
    const keys = expected[revision].entities
      .filter((key) => !key.includes('|endpoint|'))
      .map((key) => key.replace(/\|(schema|model)\|/, '|variable|'))
      .sort();
    expect(result.limitations).toEqual([]);
    expect(result.entities.map((e) => e.key)).toEqual(keys);
  });
});

describe('output (AC15)', () => {
  // Every `hidden` stands where source text must not be copied from: a body, a comment, a default.
  const files = [
    file(
      'a.ts',
      [
        '// hidden1',
        "import { x } from './x.ts';",
        "export function f(a = 'hidden2', { b = hidden3 }: { b?: string /* hidden4 */ } = {}) {",
        "  return call('hidden5'); // hidden6",
        '}',
        "export const key = 'hidden7';",
        "module.exports.value = 'hidden8';",
        'export default { run(n = hidden9) { hidden10(); } };',
        'class K { field = hidden11; m() { hidden12(); } }',
        '',
      ].join('\n'),
    ),
    file(
      'b.tsx',
      'export const View = ({ t = "hidden13" }) => <p title="hidden14">hidden15</p>;\n',
    ),
    file(
      'c.html',
      '<!-- hidden16 --><p data-a="hidden17">hidden18</p><script>hidden19()</script>\n',
    ),
    file(
      'd.css',
      "/* hidden20 */ .a { content: 'hidden21'; } @font-face { src: url(hidden22); }\n",
    ),
    file('e.js', 'function broken() { const hidden23 = ; }\n'),
  ];

  it('is the same bytes whatever the order, and every entity is valid', async () => {
    const all = [...read('head'), ...files];

    const first = await parseSources({ commitSha, packages, files: all });
    const second = await parseSources({
      commitSha,
      packages: [...packages].reverse(),
      files: [...all].reverse(),
    });

    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    for (const entity of first.entities) EntitySchema.parse(entity);
  });

  it('holds no body, comment or default value', async () => {
    const result = await parseSources({ commitSha, packages: [], files });

    expect(result.entities.length).toBeGreaterThan(files.length);
    expect(JSON.stringify(result)).not.toMatch(/hidden/);
  });
});

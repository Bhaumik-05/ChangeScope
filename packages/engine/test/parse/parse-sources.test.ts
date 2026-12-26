import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EntitySchema, entityKey, packageOf, rangeOf } from '@cs/contracts';
import { describe, expect, it } from 'vitest';
import { type ParseFile, type ParseInput, parseSources } from '../../src/index.ts';
import { lineIndex } from '../../src/parse/positions.ts';

const commitSha = 'a'.repeat(40);

function file(path: string, text: string, pkg = '.'): ParseFile {
  return { path, package: pkg, layer: 'unclassified', fileType: path.split('.').pop() ?? '', text };
}

const parse = (files: ParseFile[], packages: ParseInput['packages'] = []) =>
  parseSources({ commitSha, packages, files });

const samples = [
  file('a.js', 'export const a = () => <b>hi</b>;\n'),
  file('b.jsx', 'export const b = () => <b>hi</b>;\n'),
  file('c.ts', 'export const c: number = 1;\n'),
  file('d.tsx', 'export const d = () => <div>{1}</div>;\n'),
  file('e.html', '<!doctype html><html><body><p>hi</p></body></html>\n'),
  file('f.css', '.a > .b { color: red; }\n'),
];

describe('one file of each type (AC1)', () => {
  it('records the grammar of each and reports no limitation', async () => {
    const result = await parse(samples);

    expect(result.files.map(({ path, grammar }) => ({ path, grammar }))).toEqual([
      { path: 'a.js', grammar: 'javascript' },
      { path: 'b.jsx', grammar: 'javascript' },
      { path: 'c.ts', grammar: 'typescript' },
      { path: 'd.tsx', grammar: 'tsx' },
      { path: 'e.html', grammar: 'html' },
      { path: 'f.css', grammar: 'css' },
    ]);
    expect(result.limitations).toEqual([]);
  });

  it('makes a file entity for each, and a document for HTML', async () => {
    const { entities } = await parse(samples);

    const found = entities.filter((e) => e.kind === 'file' || e.kind === 'document');
    expect(found.map((e) => [e.path, e.kind, e.name])).toEqual([
      ['a.js', 'file', 'a.js'],
      ['b.jsx', 'file', 'b.jsx'],
      ['c.ts', 'file', 'c.ts'],
      ['d.tsx', 'file', 'd.tsx'],
      ['e.html', 'document', 'e.html'],
      ['f.css', 'file', 'f.css'],
    ]);
    for (const entity of found) EntitySchema.parse(entity);
  });

  it('builds the entity from the contracts', async () => {
    const { entities } = await parse([
      { ...file('web/src/a.ts', 'const a = 1;\n', 'web'), layer: 'client' },
    ]);

    const key = entityKey({
      package: 'web',
      path: 'web/src/a.ts',
      kind: 'file',
      qualifiedName: 'a.ts',
    });
    expect(entities.find((e) => e.kind === 'file')).toEqual({
      id: `${commitSha}:${key}`,
      key,
      kind: 'file',
      name: 'a.ts',
      qualifiedName: 'a.ts',
      layer: 'client',
      package: 'web',
      path: 'web/src/a.ts',
      range: { startLine: 1, startColumn: 1, endLine: 2, endColumn: 1 },
      exported: false,
      contentHash: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
  });

  it('gives an empty file its entity and no limitation', async () => {
    const result = await parse([file('a.ts', ''), file('b.html', ''), file('c.css', '')]);

    expect(result.entities.map((e) => e.kind)).toEqual(['file', 'document', 'file']);
    expect(result.entities[0]?.range).toEqual({
      startLine: 1,
      startColumn: 1,
      endLine: 1,
      endColumn: 1,
    });
    expect(result.limitations).toEqual([]);
  });

  it('gives a file of another type nothing', async () => {
    const result = await parse([file('a.md', '# a\n'), file('package.json', '{}')]);

    expect(result).toEqual({ entities: [], limitations: [], files: [] });
  });

  it('ignores a byte order mark and CRLF line endings', async () => {
    for (const sample of samples) {
      const windows = { ...sample, text: `\uFEFF${sample.text.replaceAll('\n', '\r\n')}` };
      const [plain, other] = [await parse([sample]), await parse([windows])];

      expect(other.limitations, sample.path).toEqual([]);
      expect(other.entities, sample.path).toEqual(plain.entities);
    }
  });
});

describe('package entities', () => {
  it('makes one for each folder with a package.json, the root included', async () => {
    const { entities } = await parse(
      [],
      [
        { folder: 'apps/web', layer: 'client' },
        { folder: '.', layer: 'shared' },
      ],
    );

    expect(entities.map((e) => [e.key, e.name, e.layer, e.range.endColumn])).toEqual([
      ['.|.|package|.', '.', 'shared', 1],
      ['apps/web|apps/web|package|apps/web', 'web', 'client', 1],
    ]);
    for (const entity of entities) EntitySchema.parse(entity);
  });
});

describe('syntax errors', () => {
  const broken = file(
    'bad.ts',
    'export function a() {}\nfunction b() { const x = ; }\nexport function c() {}\n',
  );

  it('reports each error location and keeps the file entity', async () => {
    const result = await parse([broken, file('good.ts', 'const g = 1;\n')]);

    expect(result.limitations).toEqual([
      {
        code: 'PARSE_ERROR',
        message: expect.any(String),
        path: 'bad.ts',
        range: { startLine: 2, startColumn: 24, endLine: 2, endColumn: 25 },
      },
    ]);
    expect(result.entities.filter((e) => e.kind === 'file').map((e) => e.path)).toEqual([
      'bad.ts',
      'good.ts',
    ]);
  });

  it('reports an error that the grammar marks without an error node', async () => {
    const { limitations } = await parse([file('a.css', '.b { color: ; }\n')]);

    expect(limitations.map((l) => [l.code, l.range?.startLine])).toEqual([['PARSE_ERROR', 1]]);
  });

  it('reports a missing token', async () => {
    const { limitations } = await parse([file('a.ts', 'function b() { if (x { y(); } }\n')]);

    expect(limitations.map((l) => [l.code, l.range?.startColumn])).toEqual([['PARSE_ERROR', 21]]);
  });
});

describe('determinism', () => {
  it('gives the same bytes whatever the order of the input', async () => {
    const packages: ParseInput['packages'] = [
      { folder: 'b', layer: 'server' },
      { folder: 'a', layer: 'client' },
    ];
    const files = [...samples, file('z.ts', 'const x = ;\n'), file('y.ts', 'const y = ;\n')];

    const first = await parse(files, packages);
    const second = await parse([...files].reverse(), [...packages].reverse());

    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    const ids = first.entities.map((e) => e.id);
    expect(ids).toEqual([...ids].sort());
  });

  it('finds the same lines and columns as the contracts', () => {
    const text = '\nab\r\nc😀d\n\ne';
    const rangeAt = lineIndex(text);

    for (let start = 0; start <= text.length; start += 1) {
      expect(rangeAt(start, text.length), `${start}`).toEqual(rangeOf(text, start, text.length));
    }
  });
});

describe('mern-orders', () => {
  const fixture = fileURLToPath(new URL('../../../../fixtures/mern-orders/', import.meta.url));
  const expected = JSON.parse(readFileSync(join(fixture, 'expected.json'), 'utf8')) as Record<
    'base' | 'head',
    { entities: string[] }
  >;
  const folders = ['client', 'server', 'warehouse'];
  const isTopLevel = (key: string) => /\|(file|document|package)\|/.test(key);

  function read(revision: string): ParseFile[] {
    const root = join(fixture, revision);
    return readdirSync(root, { recursive: true, encoding: 'utf8' })
      .map((path) => path.replaceAll('\\', '/'))
      .filter((path) => /\.(js|jsx|ts|tsx|html|css)$/.test(path))
      .map((path) => file(path, readFileSync(join(root, path), 'utf8'), packageOf(path, folders)));
  }

  it.each(['base', 'head'] as const)(
    'finds the files, documents and packages of %s',
    async (revision) => {
      const result = await parse(
        read(revision),
        folders.map((folder) => ({ folder, layer: 'unclassified' as const })),
      );

      expect(result.limitations).toEqual([]);
      expect(result.entities.filter((e) => isTopLevel(e.key)).map((e) => e.key)).toEqual(
        expected[revision].entities.filter(isTopLevel),
      );
    },
  );
});

import { describe, expect, it } from 'vitest';
import { loadParsers } from '../../src/parse/grammars.ts';
import { parseFile } from '../../src/parse/parse-sources.ts';
import type { Addition } from '../../src/parse/types.ts';

// F11 T4: what a resolver found in a file becomes an entity, and leaves the hash of what is around
// it ("Own tokens" in the F11 spec).

const parsers = await loadParsers();

/** Reads a file in which each `written` is a model, and gives the hashes by kind and name. */
function read(text: string, written: Record<string, string> = {}) {
  const additions = Object.entries(written).map(([name, code]): Addition => {
    const start = text.replace(/^\uFEFF/, '').indexOf(code);
    return {
      kind: 'model',
      name,
      qualifiedName: name,
      exported: false,
      start,
      end: start + code.length,
    };
  });
  const file = { path: 'm.js', package: '.', layer: 'server' as const, fileType: 'js', text };
  const { entities, names } = parseFile(
    'a'.repeat(40),
    { ...file, additions },
    'javascript',
    parsers,
  );
  return {
    entities,
    names,
    hashes: new Map(entities.map((e) => [e.key.slice('.|m.js|'.length), e.contentHash])),
  };
}

const changed = (a: ReturnType<typeof read>, b: ReturnType<typeof read>) =>
  [...b.hashes].filter(([key, hash]) => a.hashes.get(key) !== hash).map(([key]) => key);

describe('additions', () => {
  const text = (fields: string, rest = '') =>
    `const all = { a: 1, M: make('M', ${fields}) };\nfunction go() { return make('N', ${fields}); }\n${rest}`;
  const calls = (fields: string) => ({ M: `make('M', ${fields})`, N: `make('N', ${fields})` });

  it('have a place, a layer and a number like other entities', () => {
    const { entities, names } = read(`make(1);\nmake(1);`, { M: 'make(1)' });
    const model = entities.find((e) => e.kind === 'model');

    expect(model).toMatchObject({
      key: '.|m.js|model|M',
      layer: 'server',
      range: { startLine: 1, startColumn: 1, endLine: 1, endColumn: 8 },
    });
    expect(names).toEqual([{ entityId: model?.id, range: model?.range }]);
  });

  it('take their tokens out of what encloses them', () => {
    expect(changed(read(text('1')), read(text('2')))).toEqual(['variable|all', 'function|go']);
    expect(changed(read(text('1'), calls('1')), read(text('2'), calls('2')))).toEqual([
      'model|M',
      'model|N',
    ]);
  });

  it('leave an edit beside them to what encloses them', () => {
    const before = read(text('1'), calls('1'));

    expect(changed(before, read(text('1').replace('a: 1', 'a: 2'), calls('1')))).toEqual([
      'variable|all',
    ]);
    expect(changed(before, read(text('1', 'run();'), calls('1')))).toEqual(['file|m.js']);
  });

  it('can lie inside each other', () => {
    const inner = (n: number) => ({ M: `make(wrap(${n}))`, S: `wrap(${n})` });
    const before = read('x = make(wrap(1));', inner(1));

    expect(changed(before, read('x = make(wrap(2));', inner(2)))).toEqual(['model|S']);
  });

  it('are found at the same place after a byte order mark', () => {
    const plain = read(text('1'), calls('1'));

    expect(changed(plain, read(`\uFEFF${text('1')}`, calls('1')))).toEqual([]);
  });

  it('are none where the code has a syntax error', () => {
    const { entities } = read('x = make(1 +);', { M: 'make(1 +)' });

    expect(entities.map((e) => e.kind)).toEqual(['file']);
  });

  it('can give a declaration another kind', () => {
    const file = { path: 'm.js', package: '.', layer: 'server' as const, fileType: 'js' };
    const text = 'const a = make(1), b = 2;';
    const start = text.indexOf('a =');
    const details = { type: 'data-access' as const, modelOrCollection: 'A' };
    const as = { kind: 'model' as const, details, declaredAt: start };
    const plain = parseFile('a'.repeat(40), { ...file, text }, 'javascript', parsers);
    const given = parseFile(
      'a'.repeat(40),
      { ...file, text, additions: [as] },
      'javascript',
      parsers,
    );

    expect(given.entities.map((e) => e.key)).toEqual([
      '.|m.js|file|m.js',
      '.|m.js|model|a',
      '.|m.js|variable|b',
    ]);
    expect(given.entities[1]?.details).toEqual(details);
    expect(given.entities.map((e) => e.contentHash)).toEqual(
      plain.entities.map((e) => e.contentHash),
    );
  });
});

import { describe, expect, it } from 'vitest';
import { parseSources } from '../../src/index.ts';

// F03 AC19: functions assigned to a property of an object of the file. Every expected entity is
// worked out by hand.

async function parse(path: string, ...lines: string[]) {
  const { entities } = await parseSources({
    commitSha: 'a'.repeat(40),
    packages: [],
    files: [
      {
        path,
        package: '.',
        layer: 'unclassified',
        fileType: path.split('.').pop() ?? '',
        text: `${lines.join('\n')}\n`,
      },
    ],
  });
  return entities;
}

/** The entities other than the file, as `kind qualifiedName`, with `#2` for a duplicate. */
async function named(path: string, ...lines: string[]) {
  const entities = await parse(path, ...lines);
  return entities
    .filter((e) => e.kind !== 'file')
    .map((e) => `${e.kind} ${e.qualifiedName}${e.key.match(/#\d+$/)?.[0] ?? ''}`)
    .sort();
}

describe('a function assigned to a property of an object of the file', () => {
  it.each([
    ['a.js', 'const C = {};', 'C.list = async function (req, res) {};'],
    ['a.js', 'const C = {};', 'C.list = async (req, res) => {};'],
    ['a.js', 'const C = {};', 'C.list = function named() {};'],
    ['a.js', 'let C = {};', 'C.list = function* () {};'],
    ['a.js', 'var C = { n: 1 };', 'C.list = (() => 1);'],
    ['a.js', 'const C = {};', '/* a */ C /* b */ . list = () => 1'],
    ['a.ts', 'const C: Record<string, Handler> = {};', 'C.list = (req: Request) => {};'],
    ['a.ts', 'export const C = {} as Handlers;', 'C.list = () => {};'],
  ])('is a method in %s: %s %s', async (path, object, assignment) => {
    expect(await named(path, object, assignment)).toEqual(['method C.list', 'variable C']);
  });

  it('has the range of its statement, its own branches, and is not exported', async () => {
    const entities = await parse(
      'a.js',
      'const C = {};',
      'C.list = function (a) { if (a) return 1; };',
      'export default C;',
    );
    const method = entities.find((e) => e.kind === 'method');

    expect(method).toMatchObject({
      key: '.|a.js|method|C.list',
      name: 'list',
      exported: false,
      complexity: 2,
      range: { startLine: 2, startColumn: 1, endLine: 2, endColumn: 43 },
    });
  });

  it('gives its name to what is declared in it', async () => {
    expect(
      await named('a.js', 'const C = {};', 'C.list = () => {', '  function inner() {}', '};'),
    ).toEqual(['function C.list.inner', 'method C.list', 'variable C']);
  });

  it('stands beside the functions written in the object, and is numbered when set again', async () => {
    expect(
      await named('a.js', 'const C = { get() {} };', 'C.list = () => 1;', 'C.list = () => 2;'),
    ).toEqual(['method C.get', 'method C.list', 'method C.list#2', 'variable C']);
  });

  it('owns its tokens: an edit in it changes neither the file nor the object', async () => {
    const hashes = async (body: string) => {
      const entities = await parse(
        'a.js',
        'const C = {};',
        `C.list = () => ${body};`,
        'C.get = () => 1;',
      );
      return new Map(entities.map((e) => [e.key, e.contentHash]));
    };
    const [before, after] = [await hashes('1'), await hashes('2')];

    expect(
      [...before].filter(([key, hash]) => after.get(key) !== hash).map(([key]) => key),
    ).toEqual(['.|a.js|method|C.list']);
  });

  it('is left out when it has a syntax error, and the others are kept', async () => {
    expect(
      await named('a.js', 'const C = {};', 'C.a = () => { let = ; };', 'C.b = () => 1;'),
    ).toEqual(['method C.b', 'variable C']);
  });
});

describe('what gives no such entity', () => {
  it.each([
    ['a value', 'const C = {};', 'C.n = 1;'],
    ['a name', 'const C = {};', 'C.list = list;'],
    ['a wrapped function', 'const C = {};', 'C.list = asyncHandler(async () => {});'],
    ['a class', 'const C = {};', 'C.Model = class {};'],
    ['a deeper property', 'const C = { sub: {} };', 'C.sub.list = () => 1;'],
    ['a computed name', 'const C = {};', 'C[name] = () => 1;'],
    ['a name in brackets', 'const C = {};', "C['list'] = () => 1;"],
    ['two assignments in one statement', 'const C = {};', 'C.a = C.b = () => 1;'],
    ['assignments joined by a comma', 'const C = {};', 'C.a = () => 1, C.b = () => 2;'],
    ['another operator', 'const C = {};', 'C.list ||= () => 1;'],
    ['a block', 'const C = {};', 'if (x) { C.list = () => 1; }'],
    ['a function', 'const C = {};', 'function init() { C.list = () => 1; }'],
    ['the result of a call', 'const C = make();', 'C.list = () => 1;'],
    ['a function that is given properties', 'const C = () => 1;', 'C.list = () => 1;'],
    ['an import', "import C from './c';", 'C.list = () => 1;'],
    ['an object with no name', '', 'C.list = () => 1;'],
    ['an object of a function', 'function f() { const C = {}; }', 'C.list = () => 1;'],
    ['an object that is also exported', 'const C = module.exports = {};', 'C.list = () => 1;'],
  ])('%s', async (_, object, assignment) => {
    const found = await named('a.js', object, assignment);

    expect(found.filter((name) => name.startsWith('method'))).toEqual([]);
  });
});

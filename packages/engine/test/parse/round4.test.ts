import { describe, expect, it } from 'vitest';
import { parseSources } from '../../src/index.ts';
import { buildCallableEntity } from '../../src/parse/callable.ts';
import { loadParsers } from '../../src/parse/grammars.ts';
import { lineIndex } from '../../src/parse/positions.ts';

// One test for each failure that the fourth verification of F03 found. Expected results are worked
// out by hand.
const commitSha = 'a'.repeat(40);
const source = (path: string, text: string) => ({
  path,
  package: '.',
  layer: 'unclassified' as const,
  fileType: path.split('.').pop() ?? '',
  text,
});

async function parse(path: string, text: string) {
  return parseSources({ commitSha, packages: [], files: [source(path, text)] });
}

/** `kind name` of each declaration, with `+` on the exported ones. */
async function declared(text: string) {
  const { entities } = await parse('a.jsx', text);
  return entities
    .filter((e) => e.kind !== 'file')
    .map((e) => `${e.exported ? '+' : ''}${e.kind} ${e.name}`)
    .sort();
}

const exportsOf = async (text: string) =>
  (await parse('a.jsx', text)).files[0]?.exports.map((e) => `${e.local ?? '-'}>${e.exported}`);

describe('a wrapper other than memo and forwardRef', () => {
  it.each([
    ["import { SOCKET_URL } from './c';\nexport default io(SOCKET_URL);\n", '->default'],
    ["const { MONGO_URI } = require('./c');\nmodule.exports = connectDB(MONGO_URI);\n", '->='],
    ["import { API_URL } from './c';\nexports.api = connect(API_URL);\n", '->api'],
    ["import User from './User';\nmodule.exports = paginate(User);\n", '->='],
  ])('does not export an import: %j', async (text, expected) => {
    expect(await exportsOf(text)).toEqual([expected]);
  });
});

describe('memo and forwardRef', () => {
  it.each([
    ['const Button = styled.button``;', 'memo(Button)', '+variable Button'],
    ['const Guarded = withAuth(Dashboard);', 'React.memo(Guarded)', '+variable Guarded'],
    ['const input = connect(a)(B);', 'forwardRef(input)', '+variable input'],
  ])('export the name they are given: %s', async (binding, call, expected) => {
    const text = `${binding}\nexport default ${call};\n`;
    const name = expected.split(' ')[1];

    expect(await declared(text)).toEqual([expected]);
    expect(await exportsOf(text)).toEqual([`${name}>default`]);
  });
});

describe('a module.exports object with a spread', () => {
  it.each([
    ["module.exports = { ...require('./a'), ...require('./b') };\n", ['->=']],
    ['module.exports = { ...helpers };\n', ['->=']],
    ['module.exports = { ...helpers, extra: 1 };\n', ['->=', '->extra']],
  ])('records that the module passes on more than it names: %j', async (text, expected) => {
    expect(await exportsOf(text)).toEqual(expected);
  });
});

describe('an inline export with a name of its own', () => {
  it.each([
    ['exports.list = async function listOrders() {};\n', 'list>list'],
    ['exports.Model = class Order {};\n', 'Model>Model'],
  ])('is recorded under the name of its entity: %j', async (text, expected) => {
    expect(await exportsOf(text)).toEqual([expected]);
  });
});

describe('the file hash', () => {
  const fileHash = async (path: string, text: string) =>
    (await parse(path, text)).entities.find((e) => e.kind === 'file')?.contentHash;

  it.each([
    ['a.js', 'function f() {}\n'],
    ['a.js', 'export const a = 1;\n'],
    ['a.css', '.a {}\n'],
  ])('of an empty %s does not change when %j is added', async (path, added) => {
    expect(await fileHash(path, added)).toBe(await fileHash(path, ''));
  });
});

describe('the builder of a callable (AC18)', () => {
  it('leaves the named functions inside to count for themselves', async () => {
    const body = (inner: string) =>
      `{\n  const pick = (x) => (x ${inner} 1);\n  function g(y) { if (y) {} }\n  if (req) return pick(req);\n}`;
    const build = async (inner: string) => {
      const text = `router.post('/', async (req) => ${body(inner)});\n`;
      const tree = (await loadParsers()).get('javascript')?.parse(text);
      const fn = tree?.rootNode.descendantsOfType('arrow_function')[0];
      if (!fn) throw new Error('No arrow function in the sample.');
      return buildCallableEntity(
        { commitSha, file: source('a.js', text), text, rangeAt: lineIndex(text) },
        { kind: 'function', name: 'h', qualifiedName: 'h', exported: false, fn },
      );
    };
    const { entities } = await parse('a.js', `async function h(req) ${body('&&')}\n`);
    const declaredOne = entities.find((e) => e.name === 'h');

    expect((await build('&&')).complexity).toBe(2);
    expect(declaredOne?.complexity).toBe(2);
    // An edit inside `pick` is an edit to `pick`, not to the handler.
    expect((await build('||')).contentHash).toBe((await build('&&')).contentHash);
  });
});

import { describe, expect, it } from 'vitest';
import { parseSources } from '../../src/index.ts';

// F03: functions of Mongoose schemas, of objects assigned to `exports.x` and of nested objects.
// Every expected entity is worked out by hand.

async function parse(path: string, lines: string[]) {
  const fileType = path.split('.').pop() ?? '';
  const text = `${lines.join('\n')}\n`;
  const { entities } = await parseSources({
    commitSha: 'a'.repeat(40),
    packages: [],
    files: [{ path, package: '.', layer: 'unclassified', fileType, text }],
  });
  return entities.filter((e) => e.kind !== 'file');
}

/** The functions and methods of a file, as `kind qualifiedName`, with `#2` for a duplicate. */
async function callables(path: string, ...lines: string[]) {
  const entities = await parse(path, lines);
  return entities
    .filter((e) => e.kind !== 'variable')
    .map((e) => `${e.kind} ${e.qualifiedName}${e.key.match(/#\d+$/)?.[0] ?? ''}`)
    .sort();
}

describe('the names of functions in objects', () => {
  it.each([
    ['exports.api = { get() {}, post: () => 1, n: 1 };', ['method api.get', 'method api.post']],
    ['module.exports.api = { get() {} };', ['method api.get']],
    ['exports.api = { get: asyncHandler(async () => {}) };', ['method api.get']],
    ['const api = { users: { list() {} } };', ['method api.users.list']],
    ['export const api = { users: { list: () => 1 } };', ['method api.users.list']],
    ['exports.api = { users: { list() {} } };', ['method api.users.list']],
    ['export default { users: { list() {} } };', ['method default.users.list']],
    ['module.exports = { own() {}, users: { list() {} } };', ['function own', 'method users.list']],
    ['const a = { b: { c: { d: { e() {} } } } };', ['method a.b.c.d.e']],
  ])('%s', async (source, expected) => {
    expect(await callables('a.js', source)).toEqual(expected);
  });

  it('leaves out what is under a computed name', async () => {
    expect(await callables('a.js', 'const a = { [key]: { b() {} }, c: { [key]() {} } };')).toEqual(
      [],
    );
  });

  it('numbers two objects of one name', async () => {
    expect(
      await callables('a.js', 'const api = { get() {} };', 'exports.api = { get() {} };'),
    ).toEqual(['method api.get', 'method api.get#2']);
  });

  it('exports the object, not its functions', async () => {
    const entities = await parse('a.js', ['exports.api = { get() {}, users: { list() {} } };']);

    expect(entities.map((e) => [e.name, e.exported])).toEqual([
      ['get', false],
      ['list', false],
    ]);
  });
});

describe('the methods and statics of a schema', () => {
  it.each([
    ['a.js', 'const UserSchema = new Schema({});'],
    ['a.js', 'const UserSchema = new mongoose.Schema({});'],
    ['a.js', 'const UserSchema = Schema({});'],
    ['a.js', 'const UserSchema = mongoose.Schema({});'],
    ['a.ts', 'const UserSchema = new Schema<IUser>({});'],
    ['a.ts', 'export const UserSchema = new mongoose.Schema<IUser, Model<IUser>>({});'],
    ['a.ts', 'const UserSchema = Schema<IUser>({});'],
  ])('in %s, for %s', async (path, schema) => {
    expect(
      await callables(
        path,
        schema,
        'UserSchema.methods.check = function () {};',
        'UserSchema.statics.find = async () => {};',
      ),
    ).toEqual(['method UserSchema.methods.check', 'method UserSchema.statics.find']);
  });

  it('can share a name', async () => {
    const entities = await parse('a.js', [
      'const S = new Schema({});',
      'S.methods.same = function () {};',
      'S.statics.same = function (a) { if (a) return 1; };',
    ]);
    const found = entities.filter((e) => e.kind === 'method');

    expect(found.map((e) => e.key)).toEqual([
      '.|a.js|method|S.methods.same',
      '.|a.js|method|S.statics.same',
    ]);
    expect(found.map((e) => [e.name, e.exported, e.complexity])).toEqual([
      ['same', false, 1],
      ['same', false, 2],
    ]);
    expect(found[0]?.range).toEqual({ startLine: 2, startColumn: 1, endLine: 2, endColumn: 32 });
  });

  it.each([
    ['another class', 'const X = new Router();'],
    ['an object', 'const X = { methods: {} };'],
    ['another member', 'const X = mongoose.model("X");'],
    ['an import', "const { X } = require('./x');"],
    ['a schema inside a function', 'function f() { const X = new Schema({}); }'],
    ['nothing', ''],
  ])('are no entities when X is %s', async (_, binding) => {
    const found = await callables('a.js', binding, 'X.methods.y = function () {};');

    expect(found.filter((name) => name.startsWith('method'))).toEqual([]);
  });

  it('are only functions set by name on `methods` and `statics`', async () => {
    expect(
      await callables(
        'a.js',
        'const S = new Schema({});',
        'S.query.byName = function () {};',
        'S.methods.n = 1;',
        'S.methods.a.b = function () {};',
        'S.methods = { c() {} };',
      ),
    ).toEqual([]);
  });
});

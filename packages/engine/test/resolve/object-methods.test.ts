import { describe, expect, it } from 'vitest';
import { file, resolve } from './helpers.ts';

// F04 AC5: links to and from the functions of schemas, of objects assigned to `exports.x` and of
// nested objects. Every expected link and unresolved entry is worked out by hand.

const f = (path: string, ...lines: string[]) => file(path, `${lines.join('\n')}\n`);

async function found(...files: ReturnType<typeof file>[]) {
  const { links, unresolved, output } = await resolve(files, ['.'], {
    configs: { 'package.json': '{"dependencies":{"mongoose":"8","express":"5"}}' },
  });
  return {
    links: links.map((link) => link.replace(/ (?:call|new|reference) @ .*$/s, '')),
    unresolved,
    external: output.externalCallCount,
  };
}

describe('the functions of an object', () => {
  const request = f('req.js', 'export function request() {}');

  it.each([
    ['exports.api = { list() { request(); } };', 'const { api } = require("./m");', 'api.list()'],
    [
      'module.exports.api = { list: () => request() };',
      'const m = require("./m");',
      'm.api.list()',
    ],
  ])('are linked for %s', async (exported, taken, use) => {
    const { links, unresolved, external } = await found(
      request,
      f('m.js', 'const { request } = require("./req");', exported),
      f('u.js', taken, `function go() { ${use}; }`),
    );

    expect(links).toEqual([
      'CALLS m.js|method|api.list -> req.js|function|request',
      'CALLS u.js|function|go -> m.js|method|api.list',
    ]);
    expect(unresolved).toEqual([]);
    expect(external).toBe(0);
  });

  it.each([
    ['export const api = { users: { list } };', 'import { api } from "./m";', 'api.users.list'],
    [
      'const api = { users: { list } }; export default api;',
      'import api from "./m";',
      'api.users.list',
    ],
    ['export default { users: { list } };', 'import api from "./m";', 'default.users.list'],
    ['module.exports = { users: { list } };', 'const api = require("./m");', 'users.list'],
    ['exports.api = { users: { list } };', 'const { api } = require("./m");', 'api.users.list'],
  ])('are linked when nested, for %s', async (exported, taken, name) => {
    const { links, unresolved, external } = await found(
      request,
      f(
        'm.js',
        'import { request } from "./req";',
        exported.replace('list', 'list: () => request()'),
      ),
      f('u.js', taken, 'function go() { api.users.list(); }'),
    );

    expect(links).toEqual([
      `CALLS m.js|method|${name} -> req.js|function|request`,
      `CALLS u.js|function|go -> m.js|method|${name}`,
    ]);
    expect(unresolved).toEqual([]);
    expect(external).toBe(0);
  });

  it('leave the object itself without an entity', async () => {
    const { links, unresolved } = await found(
      f('m.js', 'exports.api = { list() {} };'),
      f('u.js', 'const { api } = require("./m");', 'function go(keep) { keep(api); }'),
    );

    expect(links).toEqual([]);
    expect(unresolved).toEqual(['no-entity | u.js|function|go @ 2:api']);
  });
});

describe('the methods and statics of a schema', () => {
  it('are the source of their calls, and candidates of a call on an unknown value', async () => {
    const { links, unresolved, external } = await found(
      f('hash.js', 'exports.check = function () {};'),
      f(
        'user.js',
        "const mongoose = require('mongoose');",
        "const { check } = require('./hash');",
        'const UserSchema = new mongoose.Schema({});',
        'UserSchema.methods.matchPassword = function (p) { return check(p); };',
        'UserSchema.statics.findByLogin = function () { return check(); };',
        "const User = mongoose.model('User', UserSchema);",
        'module.exports = User;',
      ),
      f(
        'login.js',
        "const User = require('./user');",
        'async function login(p) {',
        '  const user = await User.findByLogin();',
        '  return user.matchPassword(p);',
        '}',
      ),
    );

    expect(links).toEqual([
      'CALLS user.js|method|UserSchema.methods.matchPassword -> hash.js|function|check',
      'CALLS user.js|method|UserSchema.statics.findByLogin -> hash.js|function|check',
      'REFERENCES login.js|function|login -> user.js|variable|User',
      'REFERENCES user.js|method|UserSchema.methods.matchPassword -> user.js|variable|UserSchema',
      'REFERENCES user.js|method|UserSchema.statics.findByLogin -> user.js|variable|UserSchema',
      'REFERENCES user.js|variable|User -> user.js|variable|UserSchema',
    ]);
    expect(unresolved).toEqual([
      'unknown-receiver | login.js|function|login @ 3:User.findByLogin() | user.js|method|UserSchema.statics.findByLogin',
      'unknown-receiver | login.js|function|login @ 4:user.matchPassword(p) | user.js|method|UserSchema.methods.matchPassword',
    ]);
    // `new mongoose.Schema` and `mongoose.model`.
    expect(external).toBe(2);
  });
});

describe('forms that had entities before', () => {
  it('keep their entities and links', async () => {
    const { links, unresolved } = await found(
      f('a.js', 'exports.x = function () {};', 'exports.y = wrap(() => {});'),
      f('b.js', 'function p() {}', 'module.exports = { p, q() {}, r: () => 1 };'),
      f('c.js', 'export const api = { get() {} };', 'export default { s() {} };'),
      f(
        'u.js',
        'const a = require("./a");',
        'const b = require("./b");',
        'import c, { api } from "./c";',
        'function go() { a.x(); a.y(); b.p(); b.q(); b.r(); api.get(); c.s(); }',
      ),
    );

    expect(links).toEqual([
      'CALLS u.js|function|go -> a.js|function|x',
      'CALLS u.js|function|go -> a.js|function|y',
      'CALLS u.js|function|go -> b.js|function|p',
      'CALLS u.js|function|go -> b.js|function|q',
      'CALLS u.js|function|go -> b.js|function|r',
      'CALLS u.js|function|go -> c.js|method|api.get',
      'CALLS u.js|function|go -> c.js|method|default.s',
    ]);
    expect(unresolved).toEqual([]);
  });
});

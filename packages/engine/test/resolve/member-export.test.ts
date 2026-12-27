import { describe, expect, it } from 'vitest';
import { file, resolve } from './helpers.ts';

const lines = (...each: string[]) => `${each.join('\n')}\n`;
const configs = { 'package.json': '{"dependencies":{"@reduxjs/toolkit":"2"}}' };

const slice = (exported: string) =>
  file(
    'slice.js',
    lines(
      "import { createSlice } from '@reduxjs/toolkit';",
      "const slice = createSlice({ name: 'cart', reducers: {} });",
      exported,
    ),
  );
const store = (taken: string, reducer: string) =>
  file(
    'store.js',
    lines(
      "import { configureStore } from '@reduxjs/toolkit';",
      taken,
      `export const store = configureStore({ reducer: ${reducer} });`,
      'export function run() { cart(); }',
    ),
  );

describe('an export that is a member with no entity', () => {
  it.each([
    ['export default slice.reducer;', "import cart from './slice';"],
    ['module.exports = slice.reducer;', "const cart = require('./slice');"],
  ])('%s stands for the entity it is read from', async (exported, taken) => {
    const { links, unresolved, output } = await resolve(
      [slice(exported), store(taken, '{ cart }')],
      ['.'],
      { configs },
    );

    expect(links.filter((link) => link.includes(' store.js|'))).toEqual([
      'REFERENCES store.js|function|run -> slice.js|variable|slice reference @ 4:cart()',
      'REFERENCES store.js|variable|store -> slice.js|variable|slice reference @ 3:cart',
    ]);
    expect(unresolved).toEqual([]);
    // createSlice and configureStore; `cart()` has a target.
    expect(output.externalCallCount).toBe(2);
  });

  it('keeps the link through a named export of the member', async () => {
    const { links } = await resolve(
      [
        slice('export const cartReducer = slice.reducer;'),
        store("import { cartReducer as cart } from './slice';", '{ cart }'),
      ],
      ['.'],
      { configs },
    );

    expect(links).toEqual([
      'CALLS store.js|function|run -> slice.js|variable|cartReducer call @ 4:cart()',
      'REFERENCES slice.js|variable|cartReducer -> slice.js|variable|slice reference @ 3:slice',
      'REFERENCES store.js|variable|store -> slice.js|variable|cartReducer reference @ 3:cart',
    ]);
  });

  it('leaves a member that resolves with its own links', async () => {
    const { links, unresolved } = await resolve([
      file(
        'lib.js',
        lines(
          'class Users { find() {} }',
          'const api = { users: new Users(), list() {} };',
          'export default api.users;',
          'export const list = 1;',
        ),
      ),
      file('other.js', lines('const api = { list() {} };', 'export default api.list;')),
      file(
        'u.js',
        lines(
          "import users from './lib';",
          "import list from './other';",
          'export function go() { users.find(); list(); return users; }',
        ),
      ),
    ]);

    expect(links.filter((link) => link.includes(' u.js|'))).toEqual([
      'CALLS u.js|function|go -> lib.js|method|Users.find call @ 3:users.find()',
      'CALLS u.js|function|go -> other.js|method|api.list call @ 3:list()',
      // `api.users` has no entity of its own, so the value itself is `api`.
      'REFERENCES u.js|function|go -> lib.js|variable|api reference @ 3:users',
    ]);
    expect(unresolved).toEqual([]);
  });
});

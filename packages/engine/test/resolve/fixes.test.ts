import { describe, expect, it } from 'vitest';
import { file, resolve } from './helpers.ts';

// F04: what verification found. Every expected link and unresolved entry is worked out by hand.

const f = (path: string, ...lines: string[]) => file(path, `${lines.join('\n')}\n`);

/** `TYPE source -> target` for each link that is not an `IMPORTS`. */
const pairs = (links: string[]) =>
  links.map((link) => link.replace(/ (?:call|new|reference|jsx|hook|extends) @ .*$/s, ''));

/** The links of `u`, the reports and the external count. */
async function found(...files: ReturnType<typeof file>[]) {
  const { links, unresolved, output } = await resolve(files, ['.'], {
    configs: { 'package.json': '{"dependencies":{"mongoose":"8","redux":"5"}}' },
  });
  return {
    links: pairs(links).filter((link) => / u\.[jt]sx?\|/.test(link)),
    unresolved,
    external: output.externalCallCount,
  };
}

describe('two `export *` with one name, passed on by name', () => {
  const clash = [
    f('a.js', 'export class Store { get() {} }'),
    f('b.js', 'export class Store { get() {} }'),
    f('all.js', "export * from './a';", "export * from './b';"),
  ];

  it.each([
    ['`export … from`', ["export { Store } from './all';"]],
    ['an import and a list', ["import { Store } from './all';", 'export { Store };']],
  ])('links neither through %s', async (_, index) => {
    const { links } = await found(
      ...clash,
      f('index.js', ...index),
      f(
        'u.js',
        "import { Store } from './index';",
        'export function run() { const s = new Store(); s.get(); Store.make(); }',
        'export class Mine extends Store { own() { this.get(); super.get(); } }',
      ),
    );

    expect(links).toEqual([]);
  });
});

describe('a rest or array element of a required module', () => {
  const m = f(
    'm.js',
    'exports.a = function a() {};',
    'exports.format = function format() {};',
    'exports.rest = function rest() {};',
    'exports.first = function first() {};',
  );

  it('is not the export that happens to have its name', async () => {
    const { links } = await found(
      m,
      f(
        'u.js',
        "const { a, ...rest } = require('./m');",
        "const [first] = require('./m');",
        'export function run() { rest(); first(); }',
      ),
    );

    expect(links.filter((link) => /\|function\|(rest|first|a)$/.test(link))).toEqual([]);
  });

  it('leaves a member of the rest to the export that it names', async () => {
    const { links, external } = await found(
      m,
      f(
        'u.js',
        "const { a, ...rest } = require('./m');",
        'export function run() { rest.format(); }',
      ),
    );

    expect(links).toEqual(['CALLS u.js|function|run -> m.js|function|format']);
    expect(external).toBe(0);
  });
});

import { beforeAll, describe, expect, it } from 'vitest';
import { loadParsers, type Parsers } from '../../src/parse/grammars.ts';
import { readConfigText, readJestKey } from '../../src/tests/read-config.ts';

// F09 T9: what is read from the text of a configuration (AC5, AC6), by "Reading a configuration".

let parsers: Parsers;
beforeAll(async () => {
  parsers = await loadParsers();
}, 60_000);

const read = (path: string, text: string) => {
  const framework = path.startsWith('jest') ? 'jest' : 'vitest';
  const { values, isComplete } = readConfigText(path, text, framework, parsers);
  return { ...Object.fromEntries(values), isComplete };
};
const testMatch = ['**/*.it.js', '!**/old/**'];
const object = "{ testMatch: ['**/*.it.js', '!**/old/**'] }";

describe('each form of a configuration (AC5)', () => {
  it.each([
    ['jest.config.json', '{ "testMatch": ["**/*.it.js", "!**/old/**"] }'],
    ['jest.config.js', `module.exports = ${object};`],
    ['jest.config.js', `/** @type {import('jest').Config} */\nmodule.exports = (${object});`],
    ['jest.config.cjs', `const config = ${object};\nmodule.exports = config;`],
    ['jest.config.mjs', `export default ${object};`],
    [
      'jest.config.mjs',
      `import { defineConfig } from 'x';\nexport default defineConfig(${object});`,
    ],
    ['jest.config.ts', `const config: Config = ${object};\nexport default config;`],
    ['jest.config.ts', `const c = defineConfig(${object} as Config);\nexport default c;`],
    ['jest.config.mts', `export default ${object} satisfies Config;`],
    ['jest.config.cts', `export default <Config>${object};`],
    ['jest.config.js', 'export default { \'testMatch\': [`**/*.it.js`, "!**/old/**", /* x */] };'],
  ])('reads %s: %s', (path, text) => {
    expect(read(path, text)).toEqual({ testMatch, isComplete: true });
  });

  it('reads the key `jest` of a manifest', () => {
    const { values, isComplete } = readJestKey({ testMatch, verbose: true });

    expect([...values]).toEqual([['testMatch', testMatch]]);
    expect(isComplete).toBe(true);
  });

  it('reads every key, each as a string or a list, and no other', () => {
    expect(
      read(
        'jest.config.js',
        `module.exports = { rootDir: './src', roots: ['<rootDir>'], testRegex: '\\\\.it\\\\.js$',
          testPathIgnorePatterns: ['/a/', '\\x2f\\u0062\\u{2f}\\''], coverage: { ...all },
          testEnvironment: pick(), setupFiles() {}, preset: 'ts-jest/presets/js-with-ts' };`,
      ),
    ).toEqual({
      rootDir: ['./src'],
      roots: ['<rootDir>'],
      testRegex: ['\\.it\\.js$'],
      testPathIgnorePatterns: ['/a/', "/b/'"],
      isComplete: true,
    });
    expect(
      read(
        'vitest.config.ts',
        `export default defineConfig({ plugins: [react()], root: 'app', include: 'not this one',
          test: { dir: 'unit', include: ['a.js'], exclude: 'b.js', globals: true } });`,
      ),
    ).toEqual({
      root: ['app'],
      dir: ['unit'],
      include: ['a.js'],
      exclude: ['b.js'],
      isComplete: true,
    });
  });
});

describe('what cannot be read (AC6)', () => {
  it.each([
    ['no export', ''],
    ['a function', 'module.exports = () => ({ testRegex: "a" });'],
    ['an async function', 'export default async () => ({ testRegex: "a" });'],
    ['a function in defineConfig', 'export default defineConfig(() => ({ testRegex: "a" }));'],
    ['another call', 'export default merge({ testRegex: "a" });'],
    ['an import', "import config from './x';\nexport default config;"],
    ['a `let`', 'let config = { testRegex: "a" };\nexport default config;'],
    ['a syntax error', 'module.exports = { testRegex: "a", };;}'],
    ['two exports', 'module.exports = { testRegex: "a" };\nmodule.exports = {};'],
    [
      'a later change of the export',
      'module.exports = { testRegex: "a" };\nif (ci) module.exports.testRegex = "b";',
    ],
    [
      'a later change of the constant',
      'const c = { testRegex: "a" };\nc.testRegex = "b";\nmodule.exports = c;',
    ],
    ['only an export in a block', 'if (ci) { module.exports = { testRegex: "a" }; }'],
  ])('reads nothing from %s', (_name, text) => {
    expect(read('jest.config.js', text)).toEqual({ isComplete: false });
  });

  it.each([
    ['broken JSON', '{ "testRegex": "a"'],
    ['JSON that is no object', '["a"]'],
  ])('reads nothing from %s', (_name, text) => {
    expect(read('jest.config.json', text)).toEqual({ isComplete: false });
  });

  it.each([
    ['a name', 'rootDir: dir'],
    ['a shorthand', 'rootDir'],
    ['a method', 'rootDir() {}'],
    // biome-ignore lint/suspicious/noTemplateCurlyInString: it is the text of a configuration
    ['a template with a value', 'rootDir: `${dir}/x`'],
    ['a joined string', "rootDir: 'a' + 'b'"],
    ['a list with a spread', 'roots: [...all]'],
    ['a list with a name', "roots: ['a', b]"],
    ['a list with a hole', "roots: ['a', , 'b']"],
    ['a regular expression', 'testMatch: /a/'],
    ['a list where one string is needed', "rootDir: ['a', 'b']"],
    ['a spread', '...base'],
    ['a computed key', "[key]: 'a'"],
    ['projects', "projects: ['a']"],
    ['a preset', "preset: 'react-native'"],
    ['a preset with a similar name', "preset: 'ts-jester'"],
  ])('reads the rest beside %s', (_name, part) => {
    expect(read('jest.config.js', `module.exports = { ${part}, testRegex: 'a' };`)).toEqual({
      testRegex: ['a'],
      isComplete: false,
    });
  });

  it.each([
    ['a spread', '...base'],
    ['projects', "projects: ['a']"],
    ['a workspace', "workspace: 'a'"],
  ])('reads the rest beside %s in `test`', (_name, part) => {
    expect(
      read('vitest.config.ts', `export default { test: { ${part}, include: ['a.js'] } };`),
    ).toEqual({ include: ['a.js'], isComplete: false });
  });

  it('reads the rest beside a `test` of another form', () => {
    expect(read('vitest.config.ts', "export default { root: 'a', test: tests };")).toEqual({
      root: ['a'],
      isComplete: false,
    });
  });
});

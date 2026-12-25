import { describe, expect, it } from 'vitest';
import { parseSources } from '../../src/index.ts';

// One test for each failure that the third verification of F03 found. Expected results are worked
// out by hand.
const limit = 30_000;

async function parse(...files: [path: string, text: string][]) {
  return parseSources({
    commitSha: 'a'.repeat(40),
    packages: [],
    files: files.map(([path, text]) => ({
      path,
      package: '.',
      layer: 'unclassified' as const,
      fileType: path.split('.').pop() ?? '',
      text,
    })),
  });
}

/** `kind key` of each declaration, with `+` on the exported ones. */
async function declared(path: string, text: string) {
  const { entities } = await parse([path, text]);
  return entities
    .filter((e) => e.kind !== 'file' && e.kind !== 'document')
    .map((e) => `${e.exported ? '+' : ''}${e.kind} ${e.key.split('|')[3]}`)
    .sort();
}

const hashOf = async (path: string, text: string, name: string) =>
  (await parse([path, text])).entities.find((e) => e.name === name)?.contentHash;

const exportsOf = async (path: string, text: string) =>
  (await parse([path, text])).files[0]?.exports.map((e) => `${e.local ?? '-'}>${e.exported}`);

describe('a very large file', () => {
  it(
    'does not take the other files with it',
    async () => {
      const names = Array.from({ length: 126_000 }, (_, i) => `a${i}`).join(',');
      const { entities } = await parse(
        ['a.js', `var ${names},z;\n`],
        ['ok.js', 'function ok() {}\n'],
      );

      expect(entities.length).toBeGreaterThan(126_000);
      expect(entities.map((e) => e.name)).toContain('ok');
    },
    limit,
  );

  it(
    'with many grouped selectors is parsed in time',
    async () => {
      const selectors = Array.from({ length: 5000 }, (_, i) => `.a${i}`).join(',');
      const { entities } = await parse(['a.css', `${selectors}{color:red}\n`]);

      expect(entities).toHaveLength(5001);
    },
    limit,
  );
});

describe('export records of values with no local name', () => {
  it.each([
    ['module.exports = compute();', '->='],
    ['module.exports = express.Router();', '->='],
    ['module.exports = require("./x");', '->='],
    ['module.exports = new Service();', '->='],
    ['module.exports = 5;', '->='],
    ['module.exports = wrap(() => 1);', '->='],
    ['export default compute();', '->default'],
    ['export default 5;', '->default'],
    ['export default { a: 1 };', '->default'],
  ])('name none in %s', async (statement, expected) => {
    expect(await exportsOf('a.js', `${statement}\n`)).toEqual([expected]);
  });

  it('name none for export = a call', async () => {
    expect(await exportsOf('a.ts', 'export = compute();\n')).toEqual(['->=']);
  });

  it('name none when the outer target makes no entity', async () => {
    const text = 'module.exports = exports.b = wrap(() => 1);\n';

    expect(await exportsOf('a.js', text)).toEqual(['->=', '->b']);
  });

  it.each(['export default function () {}', 'export default () => 1;', 'export default class {}'])(
    'keep default for %s',
    async (statement) => {
      expect(await exportsOf('a.js', `${statement}\n`)).toEqual(['default>default']);
    },
  );
});

describe('a name exported through a wrapper', () => {
  it('is kept in an exported object', async () => {
    const text = 'module.exports = { Card: memo(Card) };\nfunction Card() {}\n';

    expect(await declared('a.js', text)).toEqual(['+function Card']);
    expect(await exportsOf('a.js', text)).toEqual(['Card>Card']);
  });

  it('can be all capitals when it is a function', async () => {
    const text = 'function FAQ() { return <b />; }\nexport default memo(FAQ);\n';

    expect(await declared('a.jsx', text)).toEqual(['+component FAQ']);
    expect(await exportsOf('a.jsx', text)).toEqual(['FAQ>default']);
  });

  it('is kept when it is imported', async () => {
    const text = "import App from './App';\nexport default memo(App);\n";

    expect(await exportsOf('a.js', text)).toEqual(['App>default']);
  });

  it.each(['PORT', 'Config'])('is not a variable such as %s', async (name) => {
    const text = `const ${name} = 3;\nmodule.exports = start(${name});\n`;

    expect(await declared('a.js', text)).toEqual([`variable ${name}`]);
    expect(await exportsOf('a.js', text)).toEqual(['->=']);
  });
});

describe('which hash changes', () => {
  it.each([
    ['', 'export declare const a: number;'],
    ['', 'export declare let v: string;'],
    ['export namespace N {}', 'export namespace N { export declare const a: number; }'],
  ])('not the file, when %j becomes %j', async (before, after) => {
    expect(await hashOf('a.ts', `foo();\n${after}\n`, 'a.ts')).toBe(
      await hashOf('a.ts', `foo();\n${before}\n`, 'a.ts'),
    );
  });

  it('the parent, when const becomes let beside a function', async () => {
    const text = 'function f() { const h = 2, g = () => 1; }';

    expect(await hashOf('a.js', text.replace('const', 'let'), 'f')).not.toBe(
      await hashOf('a.js', text, 'f'),
    );
  });

  it('not the parent, when a function is added beside its variable', async () => {
    expect(await hashOf('a.js', 'function f() { const h = 2, g = () => 1; }', 'f')).toBe(
      await hashOf('a.js', 'function f() { const h = 2; }', 'f'),
    );
  });
});

describe('a broken implementation', () => {
  it.each([
    ['function f(a: string): void;\nfunction f(a: any) { const x = ; }\n'],
    ['class K {\n  m(a: string): void;\n  m(a: any) { const x = ; }\n}\n'],
  ])('leaves no entity for its overloads: %j', async (text) => {
    const found = await declared('a.ts', `${text}function ok() {}\n`);

    expect(found.filter((d) => / (f|K\.m)$/.test(d))).toEqual([]);
    expect(found).toContain('function ok');
  });
});

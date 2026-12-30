import { describe, expect, it } from 'vitest';
import { compareFiles, lines } from '../change/helpers.ts';
import { analyze, linked, rowsIn } from './helpers.ts';

// F07 T5: the rows of SRS §3.5 on impact (AC3, AC4, AC6, AC7, AC8), test files (AC13) and a caller
// in a broken file (AC20). Every expected row is worked out by hand from the sample.

const revisions = ['base', 'head'] as const;

describe('links of real code', { timeout: 60_000 }, () => {
  it('reaches a JSX component from a TypeScript helper behind an alias (AC3)', async () => {
    const price = (value: number) => `export function price(n: number) { return n * ${value}; }\n`;
    const { impacts } = analyze(
      await compareFiles(
        {
          'tsconfig.json':
            '{ "compilerOptions": { "baseUrl": ".", "paths": { "@/*": ["src/*"] } } }',
          'src/price.ts': price(1),
          'src/Cart.jsx': lines(
            "import { price } from '@/price';",
            'export function Cart() {',
            '  return <p>{price(2)}</p>;',
            '}',
          ),
        },
        { 'src/price.ts': price(2) },
      ),
    );

    for (const revision of revisions) {
      expect(rowsIn(revision, impacts)).toEqual([
        'src/Cart.jsx:Cart -> src/price.ts:price (src/price.ts:price)',
      ]);
    }
    for (const { distance, evidencePath } of impacts) {
      expect(distance).toBe(1);
      expect(evidencePath.steps).toMatchObject([
        {
          type: 'CALLS',
          evidence: [{ startLine: 3, startColumn: 14, endLine: 3, endColumn: 22 }],
        },
      ]);
    }
  });

  it('reaches only the component that calls the changed function of a module (AC4)', async () => {
    const shared = (value: number) =>
      lines(`export function used() { return ${value}; }`, 'export function other() { return 0; }');
    const component = (name: string, called: string) =>
      lines(
        "import { other, used } from './shared.js';",
        `export function ${name}() { return <p>{${called}()}</p>; }`,
      );
    const { impacts } = analyze(
      await compareFiles(
        {
          'shared.js': shared(1),
          'One.jsx': component('One', 'used'),
          'Two.jsx': component('Two', 'other'),
        },
        { 'shared.js': shared(2) },
      ),
    );

    for (const revision of revisions) {
      expect(rowsIn(revision, impacts)).toEqual(['One.jsx:One -> shared.js:used (shared.js:used)']);
    }
  });

  it('starts an added function in head, a deleted one in base, a modified one in both (AC6)', async () => {
    const { changes, ...compared } = await compareFiles(
      {
        'ops.js': lines('export function gone() {}', 'export function kept() { return 1; }'),
        'callers.js': lines(
          "import { fresh, gone, kept } from './ops.js';",
          'export function useFresh() { fresh(); }',
          'export function useGone() { gone(); }',
          'export function useKept() { kept(); }',
        ),
      },
      { 'ops.js': lines('export function kept() { return 2; }', 'export function fresh() {}') },
    );
    const { impacts } = analyze({ ...compared, changes });

    expect(changes.changedEntities.map(({ changeKind }) => changeKind).sort()).toEqual([
      'added',
      'deleted',
      'modified',
    ]);
    expect(rowsIn('base', impacts)).toEqual([
      'callers.js:useGone -> ops.js:gone (ops.js:gone)',
      'callers.js:useKept -> ops.js:kept (ops.js:kept)',
    ]);
    expect(rowsIn('head', impacts)).toEqual([
      'callers.js:useFresh -> ops.js:fresh (ops.js:fresh)',
      'callers.js:useKept -> ops.js:kept (ops.js:kept)',
    ]);
  });

  it('leaves out a caller that a syntax error hides, in that revision only (AC20)', async () => {
    const target = (value: number) => `export function target() { return ${value}; }\n`;
    const caller = (name: string, call: string) =>
      lines(
        "import { target } from './target.js';",
        `export function ${name}() {`,
        `  return ${call};`,
        '}',
      );
    const input = await compareFiles(
      {
        'target.js': target(1),
        'broken.js': caller('broken', 'target()'),
        'intact.js': caller('intact', 'target()'),
      },
      { 'target.js': target(2), 'broken.js': caller('broken', 'target() + ') },
    );
    const { impacts } = analyze(input);

    expect(rowsIn('base', impacts)).toEqual([
      'broken.js:broken -> target.js:target (target.js:target)',
      'intact.js:intact -> target.js:target (target.js:target)',
    ]);
    // The function has no entity in head. The call can still be read, so it belongs to the file.
    expect(rowsIn('head', impacts)).toEqual([
      'file broken.js -> target.js:target (target.js:target)',
      'intact.js:intact -> target.js:target (target.js:target)',
    ]);
    expect(input.head.index.diagnostics).toMatchObject([
      { code: 'PARSE_ERROR', path: 'broken.js' },
    ]);
  });
});

describe('links of a test file (AC13)', { timeout: 60_000 }, () => {
  const lib = (value: number) =>
    lines(`export function add() { return ${value}; }`, `console.log(${value});`);
  const check = (value: number) =>
    lines("import { add } from './lib.js';", `export function check() { add(); return ${value}; }`);
  const files = {
    'lib.js': lib(1),
    // One calls the changed function, the other only imports the changed file.
    'lib.test.js': check(1),
    'other.test.js': "import './lib.js';\n",
    'runner.js': lines(
      "import { check } from './lib.test.js';",
      'export function run() { check(); }',
    ),
  };

  it('are not followed, nor is what is reached only through them', async () => {
    const input = await compareFiles(files, { 'lib.js': lib(2) });

    expect(input.changes.changedEntities.map(({ key }) => key)).toEqual([
      '.|lib.js|file|lib.js',
      '.|lib.js|function|add',
    ]);
    expect(analyze(input).impacts).toEqual([]);
  });

  it('do not hide production code that calls a changed function of a test file', async () => {
    const { impacts } = analyze(await compareFiles(files, { 'lib.test.js': check(2) }));

    for (const revision of revisions) {
      expect(rowsIn(revision, impacts)).toEqual([
        'runner.js:run -> lib.test.js:check (lib.test.js:check)',
      ]);
    }
  });
});

describe('links that later features make, written by hand', () => {
  it('reaches the page that uses a changed selector, not one of another package (AC7)', () => {
    const { impacts } = analyze(
      linked(
        ['shop/page ~> shop/.banner USES_STYLE', 'blog/page ~> blog/.banner USES_STYLE'],
        ['shop/.banner'],
      ),
    );

    for (const revision of revisions) {
      expect(rowsIn(revision, impacts)).toEqual(['shop/page ~> shop/.banner (shop/.banner)']);
    }
  });

  it('marks only the client side of an inferred request as inferred (AC8)', () => {
    const { impacts } = analyze(
      linked(
        [
          'createOrder -> Order WRITES',
          'endpoint -> createOrder HANDLED_BY',
          'placeOrder ~> endpoint REQUESTS',
          'Checkout -> placeOrder CALLS',
        ],
        ['Order'],
      ),
    );

    const inferred = impacts.map((i) => [i.revision, i.entityId.slice(41), i.inferred]);
    expect(inferred).toEqual(
      revisions.flatMap((revision) => [
        [revision, 'createOrder', false],
        [revision, 'endpoint', false],
        [revision, 'placeOrder', true],
        [revision, 'Checkout', true],
      ]),
    );
  });
});

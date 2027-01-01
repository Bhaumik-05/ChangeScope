import { compareFiles, lines } from '../change/helpers.ts';

/** In the source of the sample only: in no name and no path. */
export const MARKER = 'ONLY_IN_SOURCE';

/**
 * A comparison with several changes, impacts, unresolved references and limitations. The marker is
 * in comments, string literals, parameter defaults and unresolved expressions of the changed and
 * the affected code.
 */
export const compareSample = () => {
  const core = (value: number, parameter: string) =>
    lines(
      `// ${MARKER}`,
      `export function one() { return '${MARKER} ${value}'; }`,
      `export function two(${parameter} = '${MARKER}') { return ${value}; } /* ${MARKER} */`,
    );
  const saving = (name: string, value: number) =>
    lines(`export class ${name} {`, `  save() { return '${MARKER} ${value}'; }`, '}');
  return compareFiles(
    {
      'package.json': `{ "name": "shop", "description": "${MARKER}" }\n`,
      'both.js': `const x = ; // ${MARKER}\n`,
      'fixed.js': `const y = ; // ${MARKER}\n`,
      'core.js': core(1, 'a'),
      'cart.js': saving('Cart', 1),
      'order.js': saving('Order', 1),
      'user.js': lines(
        "import { one, two } from './core.js';",
        `import './${MARKER}.js';`,
        `export function user(x, y = '${MARKER}') {`,
        `  one('${MARKER}'); two(); one();`,
        `  x.save('${MARKER}'); // ${MARKER}`,
        `  x.save(y, \`${MARKER}\`);`,
        '}',
      ),
      'Page.jsx': lines(
        "import { user } from './user.js';",
        `export function Page() { user(); return <p title="${MARKER}">${MARKER}</p>; }`,
      ),
    },
    {
      'package.json': `{ "name": "shop", "description": "${MARKER} 2" }\n`,
      'fixed.js': 'const y = 1;\n',
      'core.js': core(2, 'b'),
      'cart.js': saving('Cart', 2),
    },
  );
};

/**
 * A comparison whose test files are found by a configuration that is read and by two that are not.
 * The marker is in the comments, titles and literals of the tests and in every configuration.
 *
 * - `a.it.js` uses `one`, `two` and the deleted `gone`; `b.test.js` uses `caller`, which calls `one`
 * - `c.test.js` uses `two` through the helper `show`
 * - `d.test.js` may call `Cart.save` or `Order.save`, which cannot be told apart
 * - nothing uses `alone` and `other`
 */
export const testedSample = () => {
  const names = (value: number) =>
    lines(
      `export function one() { return ${value}; }`,
      `export function two() { return ${value}; }`,
    );
  const saving = (name: string, value: number) =>
    lines(`export class ${name} {`, `  save() { return ${value}; }`, '}');
  const alone = (value: number) =>
    lines(
      `export function alone() { return ${value}; }`,
      `export function other() { return ${value}; }`,
    );
  const test = (...body: string[]) =>
    lines(...body.slice(0, -1), `it('${MARKER}', () => {`, `  ${body.at(-1)} // ${MARKER}`, '});');
  return compareFiles(
    {
      'package.json': `{ "devDependencies": { "jest": "30" }, "description": "${MARKER}" }\n`,
      'jest.config.js': lines(
        `// ${MARKER}`,
        `module.exports = { testMatch: ['**/*.it.js', '**/${MARKER}/*'], displayName: '${MARKER}' };`,
      ),
      // Neither is read, so the defaults of Jest hold beside the pattern above.
      'jest.config.e2e.js': `module.exports = () => ({ testRegex: '${MARKER}' });\n`,
      'jest.config.unit.js': `module.exports = { ...load('${MARKER}'), rootDir: '../${MARKER}' };\n`,
      'code.js': `${names(1)}export function gone() { return 1; }\n`,
      'caller.js': lines(
        "import { one } from './code.js';",
        'export function caller() { return one(); }',
      ),
      'cart.js': saving('Cart', 1),
      'order.js': saving('Order', 1),
      'lonely.js': alone(1),
      'show.js': lines(
        "import '@testing-library/react';",
        "import { two } from './code.js';",
        `export function show() { two('${MARKER}'); }`,
      ),
      'a.it.js': test("import { one, two, gone } from './code.js';", 'one(); two(); gone();'),
      'b.test.js': test("import { caller } from './caller.js';", `caller('${MARKER}');`),
      'c.test.js': test("import { show } from './show.js';", 'show();'),
      'd.test.js': test(`const cart = load('${MARKER}');`, `cart.save('${MARKER}');`),
      'e2e.js': lines("import { test } from '@playwright/test';", `test('${MARKER}');`),
    },
    {
      'code.js': names(2),
      'cart.js': saving('Cart', 2),
      'order.js': saving('Order', 2),
      'lonely.js': alone(2),
    },
  );
};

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

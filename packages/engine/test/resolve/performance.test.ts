import { describe, expect, it } from 'vitest';
import { file, resolve } from './helpers.ts';

// F04: inputs that once took many seconds. The limits are far above what each now takes, so a slow
// machine does not fail them.

const limit = 10_000;
const allowed = { timeout: 120_000 };

async function timed(files: ReturnType<typeof file>[]) {
  const start = performance.now();
  const found = await resolve(files);
  return { ...found, taken: performance.now() - start };
}

describe('time', () => {
  it('for a variable set and used two thousand times', allowed, async () => {
    const body = 'd = new A(); d.save(); '.repeat(2000);
    const { taken } = await timed([
      file('u.js', `class A { save() {} }\nexport function go() { let d = new A(); ${body}}\n`),
    ]);

    expect(taken).toBeLessThan(limit);
  });

  it('for a property of an object set and used two thousand times', allowed, async () => {
    const sets = 'C.run = function () {};\n'.repeat(2000);
    const { taken } = await timed([
      file('u.js', `const C = {};\n${sets}function go() { ${'C.run(); '.repeat(2000)}}\n`),
    ]);

    expect(taken).toBeLessThan(limit);
  });

  it('for a name passed on through a chain of files', allowed, async () => {
    const depth = 22;
    const chain = Array.from({ length: depth }, (_, i) =>
      file(`b${i}.js`, `export { x } from './b${i + 1}';\n`),
    );
    const { links, taken } = await timed([
      ...chain,
      file(`b${depth}.js`, 'export function x() {}\n'),
      file('u.js', "import { x } from './b0';\nx();\n"),
    ]);

    expect(taken).toBeLessThan(limit);
    expect(links).toHaveLength(1);
  });

  it('for variables that are each set from one another', allowed, async () => {
    const lines = Array.from({ length: 20 }, (_, i) => `const a${i + 1} = a${i} || a${i};`);
    const { taken } = await timed([
      file('u.js', `class A { run() {} }\nconst a0 = new A();\n${lines.join('\n')}\na20.run();\n`),
    ]);

    expect(taken).toBeLessThan(limit);
  });
});

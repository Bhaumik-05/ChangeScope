import { describe, expect, it } from 'vitest';
import type { Comparison } from '../../src/index.ts';
import { compareFiles, lines } from './helpers.ts';

// F06 T9: AC20. Every text is copied by hand from the source that the test commits. A range ends
// before a closing semicolon (F03).

/** The texts of each reported entity, by its key without the package. An absent side stays absent. */
function textsOf({ changes, evidence }: Comparison) {
  expect(evidence.map(({ baseId, headId }) => [baseId, headId])).toEqual(
    changes.changedEntities.map(({ baseId, headId }) => [baseId, headId]),
  );
  return Object.fromEntries(
    changes.changedEntities.map(({ key }, i) => {
      const { baseId, headId, ...texts } = evidence[i] ?? {};
      return [key.slice(key.indexOf('|') + 1), texts];
    }),
  );
}

const mark = '\uFEFF';

describe('paired evidence (AC20)', { timeout: 60_000 }, () => {
  for (const [name, start] of [
    ['a plain file', ''],
    ['a file with a byte order mark', mark],
  ] as const) {
    it(`holds the text of the sides that exist, in ${name}`, async () => {
      const result = await compareFiles(
        {
          'a.js':
            start +
            lines(
              "function edited() { return 'BASE_EDITED'; }",
              "function same() { return 'SAME'; }",
              'function gone() {',
              "  return 'BASE_GONE';",
              '}',
            ),
        },
        {
          'a.js':
            start +
            lines(
              "function edited() { return 'HEAD_EDITED'; }",
              "function same() { return 'SAME'; }",
              'function fresh() {',
              "  return 'HEAD_FRESH';",
              '}',
            ),
        },
      );

      expect(textsOf(result)).toStrictEqual({
        'a.js|function|edited': {
          base: "function edited() { return 'BASE_EDITED'; }",
          head: "function edited() { return 'HEAD_EDITED'; }",
        },
        'a.js|function|fresh': { head: "function fresh() {\n  return 'HEAD_FRESH';\n}" },
        'a.js|function|gone': { base: "function gone() {\n  return 'BASE_GONE';\n}" },
      });
      const written = JSON.stringify(result.changes);
      expect(written).not.toMatch(/BASE_|HEAD_|SAME/);
    });
  }

  it('holds the text of a whole file, without its byte order mark', async () => {
    const result = await compareFiles(
      { 'a.js': `${mark}start('BASE_FILE');\r\n`, 'b.html': '<p>BASE_PAGE</p>\n' },
      { 'a.js': `${mark}start('HEAD_FILE');\r\n`, 'b.html': '<p>HEAD_PAGE</p>\n' },
    );

    expect(textsOf(result)).toStrictEqual({
      'a.js|file|a.js': { base: "start('BASE_FILE');\r\n", head: "start('HEAD_FILE');\r\n" },
      'b.html|document|b.html': { base: '<p>BASE_PAGE</p>\n', head: '<p>HEAD_PAGE</p>\n' },
    });
    expect(JSON.stringify(result.changes)).not.toMatch(/BASE_|HEAD_/);
  });

  it('reads each side of a renamed file under its own path', async () => {
    const same = lines(
      "function one() { return 'ONE'; }",
      "function two() { return 'TWO'; }",
      "function three() { return 'THREE'; }",
    );
    const result = await compareFiles(
      { 'old.js': `${same}function f(a) { return 'BASE_F'; }\n` },
      { 'old.js': null, 'new.ts': `${same}function f(a) { return 'HEAD_F'; }\n` },
    );

    expect(textsOf(result)).toStrictEqual({
      'new.ts|file|new.ts': {
        base: `${same}function f(a) { return 'BASE_F'; }\n`,
        head: `${same}function f(a) { return 'HEAD_F'; }\n`,
      },
      'new.ts|function|f': {
        base: "function f(a) { return 'BASE_F'; }",
        head: "function f(a) { return 'HEAD_F'; }",
      },
    });
  });

  it('has empty text for a package', async () => {
    const result = await compareFiles(
      { 'a.js': 'start();\n' },
      { 'web/package.json': '{ "name": "SECRET_NAME" }\n' },
    );

    expect(textsOf(result)).toStrictEqual({ 'web|package|web': { head: '' } });
  });

  it('has no text for a side that was not read', async () => {
    const result = await compareFiles(
      { 'a.js': "start('BASE_FILE');\n" },
      { 'a.js': `start('HEAD_FILE');\n${'// long\n'.repeat(150_000)}` },
    );

    expect(result.changes.changedEntities).toMatchObject([{ fallbackReason: 'not-analyzed' }]);
    expect(textsOf(result)).toStrictEqual({
      'a.js|file|a.js': { base: "start('BASE_FILE');\n" },
    });
    expect(JSON.stringify(result.changes)).not.toMatch(/BASE_|HEAD_/);
  });
});

describe('evidence of a selector (AC20)', { timeout: 60_000 }, () => {
  for (const [name, start] of [
    ['a plain file', ''],
    ['a file with a byte order mark', mark],
  ] as const) {
    it(`holds every rule that mentions it, as written, in ${name}`, async () => {
      const sheet = (color: string) =>
        start +
        lines(
          '.a { margin: 0; } /* between */',
          '.b { margin: 1px; }',
          '@media print {',
          `  p .a, .c { /* kept */ color: ${color}; }`,
          '}',
          'p { margin: 2px; }',
        );
      const result = await compareFiles({ 'a.css': sheet('red') }, { 'a.css': sheet('blue') });

      expect(textsOf(result)).toStrictEqual({
        'a.css|selector|.a': {
          base: '.a { margin: 0; }\np .a, .c { /* kept */ color: red; }',
          head: '.a { margin: 0; }\np .a, .c { /* kept */ color: blue; }',
        },
        'a.css|selector|.c': {
          base: 'p .a, .c { /* kept */ color: red; }',
          head: 'p .a, .c { /* kept */ color: blue; }',
        },
      });
      expect(JSON.stringify(result.changes)).not.toMatch(/kept|margin|blue/);
    });
  }

  it('holds a rule once when it is written inside another rule for the same name', async () => {
    const result = await compareFiles(
      { 'a.css': '.b { margin: 0; }\n' },
      {
        'a.css': '.b { margin: 0; }\n.a { margin: 0; .a:hover { color: red; } }\n.a { top: 0; }\n',
      },
    );

    expect(textsOf(result)).toStrictEqual({
      'a.css|selector|.a': {
        head: '.a { margin: 0; .a:hover { color: red; } }\n.a { top: 0; }',
      },
    });
  });

  it('holds only its own text for a style rule', async () => {
    const result = await compareFiles(
      { 'a.css': 'p { margin: 0; }\np { top: 0; }\n' },
      { 'a.css': 'p { margin: 0; }\np { top: 1px; }\n' },
    );

    expect(textsOf(result)).toStrictEqual({
      'a.css|style-rule|p#2': { base: 'p { top: 0; }', head: 'p { top: 1px; }' },
    });
  });
});

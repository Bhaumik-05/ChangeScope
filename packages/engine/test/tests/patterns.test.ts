import picomatch from 'picomatch';
import { describe, expect, it } from 'vitest';
import { compileGlob, jestGlobs, vitestExcludes, vitestIncludes } from '../../src/tests/globs.ts';
import { compileRegExp, newBudget, type PathMatcher } from '../../src/tests/patterns.ts';

// F09 T8: what the patterns of a configuration mean (AC5), and patterns that would be slow (AC7).
// The expected paths are worked out by hand. The random patterns are compared with the libraries
// that the tools use, on texts that are too short to be slow there.

/** Which of `paths` match. */
const chosen = (matcher: PathMatcher | undefined, paths: readonly string[]) => {
  expect(matcher).toBeDefined();
  return paths.filter((path) => matcher?.(path));
};

describe('a list of Jest globs (AC5)', () => {
  it.each<[string, string[], string[], string[]]>([
    [
      'a group',
      ['**/test/**/*.test.(ts|js)'],
      ['/app/test/a.test.ts', '/app/test/deep/b.test.js'],
      ['/app/src/a.test.ts', '/app/test/a.test.tsx', '/app/test/a.ts'],
    ],
    [
      'the pattern of the documentation',
      ['**/+(*.)+(spec|test).+(ts|js)?(x)'],
      ['/app/a.spec.ts', '/app/b.test.jsx'],
      ['/app/spec.ts', '/app/a.spec.css'],
    ],
    [
      'the folder of the configuration',
      ['<rootDir>/unit/**/*.js'],
      ['/app/unit/a.js', '/app/unit/deep/b.js'],
      ['/app/lib/unit/a.js', '/unit/a.js'],
    ],
    // Jest matches the whole path, so this names no file.
    ['a relative glob', ['unit/**/*.js'], [], ['/app/unit/a.js', '/unit/a.js']],
    ['a file that starts with a dot', ['**/*.js'], ['/app/.a.js', '/app/.b/c.js'], []],
    ['a later `!`', ['**/*.js', '!**/b.js'], ['/app/a.js'], ['/app/b.js']],
    ['an earlier `!`', ['!**/b.js', '**/*.js'], ['/app/a.js', '/app/b.js'], []],
    ['only `!`', ['!**/b.js'], ['/app/a.js', '/app/c.css'], ['/app/b.js']],
    // Not a negation in Jest: one of the two characters.
    ['`[!a]`', ['**/[!a].js'], ['/app/a.js', '/app/!.js'], ['/app/b.js']],
  ])('reads %s', (_name, globs, matched, others) => {
    expect(chosen(jestGlobs(globs, '/app'), [...matched, ...others])).toEqual(matched);
  });

  it('takes the name of the folder as it is', () => {
    const matcher = jestGlobs(['<rootDir>/*.js'], '/pack (a)');

    expect(chosen(matcher, ['/pack (a)/x.js', '/pack a/x.js'])).toEqual(['/pack (a)/x.js']);
  });
});

describe('a list of Vitest globs (AC5)', () => {
  it.each<[string, string[], string[], string[]]>([
    [
      'braces',
      ['test/unit/**/*.test.{js,ts}'],
      ['/app/test/unit/a.test.js', '/app/test/unit/deep/b.test.ts'],
      ['/app/test/a.test.js', '/other/test/unit/a.test.js', '/app/deep/test/unit/a.test.js'],
    ],
    ['a leading `./`', ['./src/*.js'], ['/app/src/a.js'], ['/app/a.js']],
    ['an absolute glob', ['/app/src/*.js'], ['/app/src/a.js'], ['/src/a.js', '/app/app/src/a.js']],
    ['a `!` after', ['**/*.js', '!**/b.js'], ['/app/a.js'], ['/app/b.js']],
    ['a `!` before', ['!**/b.js', '**/*.js'], ['/app/a.js'], ['/app/b.js']],
    ['`[!a]`', ['[!a].js'], ['/app/b.js'], ['/app/a.js']],
    ['an empty glob', ['', 'a.js'], ['/app/a.js'], ['/app/b.js']],
    // Vitest opens a folder only if its name matches that part of a glob, as `x.js` does here.
    ['`**` inside a name', ['**.js'], ['/app/a.js', '/app/x.js/a.js'], ['/app/src/a.js']],
    ['the same below a folder', ['src/**.js'], ['/app/src/a.js'], ['/app/src/x/a.js']],
  ])('reads %s as `include`', (_name, globs, matched, others) => {
    expect(chosen(vitestIncludes(globs, '/app'), [...matched, ...others])).toEqual(matched);
  });

  it.each<[string, string[], string[], string[]]>([
    ['a name', ['b.js'], ['/app/b.js'], ['/app/src/b.js', '/app/a.js']],
    ['a folder', ['src/old'], ['/app/src/old/a.js', '/app/src/old/x/b.js'], ['/app/src/older.js']],
    ['a folder anywhere', ['**/e2e/**'], ['/app/e2e/a.js', '/app/x/e2e/a.js'], ['/app/e2e.js']],
    // Only a pattern of `include` can be a negation.
    ['a `!`', ['!a.js'], [], ['/app/a.js', '/app/b.js']],
  ])('reads %s as `exclude`', (_name, globs, matched, others) => {
    expect(chosen(vitestExcludes(globs, '/app'), [...matched, ...others])).toEqual(matched);
  });

  it('reads them from the root of the repository', () => {
    expect(chosen(vitestIncludes(['src/*.js'], '/'), ['/src/a.js', '/a.js'])).toEqual([
      '/src/a.js',
    ]);
  });

  it.each(['../src/*.js', 'src/../../x.js', '/other/*.js'])('refuses %s', (glob) => {
    expect(vitestIncludes([glob], '/app')).toBeUndefined();
    expect(vitestExcludes([glob], '/app')).toBeUndefined();
  });
});

describe('a regular expression (AC5)', () => {
  it.each<[string, string[], string[]]>([
    ['\\.it\\.js$', ['/app/a.it.js'], ['/app/a.test.js', '/app/a.it.jsx', '/app/ait.js']],
    ['/__tests__/helpers/', ['/app/__tests__/helpers/a.js'], ['/app/__tests__/a.js']],
    ['\\.helper\\.ts$', ['/a.helper.ts'], ['/a.helper.tsx']],
    [
      '(/__tests__/.*|(\\.|/)(test|spec))\\.[jt]sx?$',
      ['/a/__tests__/x/b.ts', '/a/c.test.js', '/a/spec.tsx'],
      ['/a/latest.js', '/a/c.test.mjs'],
    ],
    ['^/app/(?!old/).*\\.js$', ['/app/a.js', '/app/older/a.js'], ['/app/old/a.js', '/b/app/a.js']],
    ['(?:unit|it){2}', ['/unitit', '/itit'], ['/unit/it']],
    ['\\bunit\\b', ['/a/unit.js', '/a-unit-b'], ['/units', '/a_unit']],
    ['', ['/anything'], []],
  ])('means what it means in JavaScript: %s', (source, matched, others) => {
    expect(chosen(compileRegExp(source), [...matched, ...others])).toEqual(matched);
  });
});

/** Repeatable numbers from 0 up to `below`. */
function numbers(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * below);
  };
}

type Random = ReturnType<typeof numbers>;
const pick = <T>(random: Random, items: readonly T[]) => items[random(items.length)] as T;
const many = (random: Random, most: number, make: () => string) =>
  Array.from({ length: random(most + 1) }, make).join('');

describe('random patterns', { timeout: 60_000 }, () => {
  /** A pattern without a repetition inside another one. */
  function regExpOf(random: Random, depth: number, mayRepeat: boolean): string {
    const atoms = ['a', 'b', '/', '\\.', '.', '[ab]', '[^a]', '[a-b.]', '\\w', '\\W', '\\s', '\\d'];
    const element = (): string => {
      const choice = random(depth > 0 ? 14 : 9);
      if (choice === 8) return pick(random, ['^', '$', '\\b', '\\B']);
      const repeat = mayRepeat && choice % 2 === 0;
      const times = repeat ? pick(random, ['*', '+', '{2}', '{1,2}', '{2,}', '*?']) : '';
      const optional = repeat ? '' : pick(random, ['', '', '?', '??', '{0,1}', '{1}']);
      if (choice < 8) return pick(random, atoms) + (times || optional);
      const inner = [0, ...Array(random(2)).keys()].map(() =>
        regExpOf(random, depth - 1, mayRepeat && !repeat),
      );
      const open = pick(random, ['(', '(?:', '(?=', '(?!']);
      return `${open}${inner.join('|')})${times || optional}`;
    };
    return many(random, 4, element);
  }

  it('match as `RegExp` does', () => {
    const random = numbers(1);
    let matches = 0;
    let total = 0;
    for (let i = 0; i < 4_000; i += 1) {
      const source = regExpOf(random, 2, true);
      const theirs = new RegExp(source);
      const ours = compileRegExp(source);
      expect(ours, source).toBeDefined();
      for (let j = 0; j < 12; j += 1) {
        const text = many(random, 7, () => pick(random, ['a', 'b', '/', '.', ' ', '\n', '1']));
        const expected = theirs.test(text);
        if (ours?.(text) !== expected) expect.fail(`/${source}/ on ${JSON.stringify(text)}`);
        matches += expected ? 1 : 0;
        total += 1;
      }
    }
    // Both answers are common, so the comparison means something.
    expect(matches).toBeGreaterThan(total / 10);
    expect(matches).toBeLessThan((total * 9) / 10);
  });

  it.each([false, true])('match as `picomatch` does, with `posix` %s', (posix) => {
    const pieces = [
      ...['a', 'b', 'a', 'b', '/', '/', '.', '*', '**', '**/', '?', '!', '[ab]', '[!a]', '[^a]'],
      ...['{a,b}', '{a,b/}', '(a|b)', '@(a|b)', '+(a|b)', '*(a)', '?(b)', '!(a)', '!(a|b*)', '\\*'],
    ];
    const options = { dot: true, windows: false, posix };
    const random = numbers(2);
    let matches = 0;
    let invalid = 0;
    for (let i = 0; i < 6_000; i += 1) {
      const glob = pick(random, pieces) + many(random, 5, () => pick(random, pieces));
      const ours = compileGlob(glob, posix);
      if (!ours) {
        // `picomatch` takes an invalid expression for one that matches nothing.
        expect(() => picomatch.makeRe(glob, { ...options, debug: true }), glob).toThrow();
        invalid += 1;
        continue;
      }
      const theirs = picomatch(glob, options);
      for (let j = 0; j < 12; j += 1) {
        const text = many(random, 7, () => pick(random, ['a', 'b', 'a', 'b', '/', '.', '!']));
        const expected = theirs(text);
        if (ours.matches(text) !== expected) expect.fail(`${glob} on ${JSON.stringify(text)}`);
        matches += expected ? 1 : 0;
      }
    }
    expect(matches).toBeGreaterThan(3_000);
    expect(invalid).toBeLessThan(600);
  });
});

describe('a pattern that is refused from its text (AC7)', () => {
  it.each([
    ['a repetition inside a repetition', '(a+)+$'],
    ['the same, deeper', '(?:b(?:a*|c)){2,}'],
    ['the same in a lookahead', '(?:(?=a*)b)+'],
    ['a fixed number of repetitions', '((a{50}){50}){50}'],
    ['too many states', 'a{5001}'],
    ['too many states without a character', '(?:){1000000000}'],
    ['lookbehind', '(?<=a)b'],
    ['a back reference', '(a)\\1'],
    ['a named back reference', '(?<x>a)\\k<x>'],
    ['a flag inside the pattern', '(?i:a)'],
    ['an open group', '(a'],
    ['a class in the wrong order', '[b-a]'],
    ['groups that are nested too deeply', `${'('.repeat(5_000)}a${')'.repeat(5_000)}`],
    ['a pattern that is too long', 'a'.repeat(1_000_000)],
  ])('refuses %s', (_name, source) => {
    expect(compileRegExp(source)).toBeUndefined();
  });

  it('keeps an optional part inside a repetition', () => {
    const matcher = compileRegExp('^(?:/a?b?)+(?:\\.[jt]sx?)?$');

    expect(chosen(matcher, ['/ab/b.jsx', '/a/', '/ba'])).toEqual(['/ab/b.jsx', '/a/']);
  });

  it.each([
    ['too many states', '{a,b}'.repeat(2_000)],
    ['groups that are nested too deeply', `${'@('.repeat(5_000)}a${')'.repeat(5_000)}`],
    ['a glob that is too long', '*'.repeat(1_000_000)],
    ['an empty one', ''],
  ])('refuses a glob with %s', (_name, glob) => {
    expect(jestGlobs([glob], '/')).toBeUndefined();
  });

  // `picomatch` itself never ends on four or more.
  it.each(['', 'a', '**/a'])('refuses a glob that ends in backslashes, after "%s"', (start) => {
    const glob = start + '\\'.repeat(4);
    expect(vitestIncludes([glob], '/')).toBeUndefined();
    expect(vitestIncludes([`${glob}/*.js`], '/')).toBeUndefined();
  });

  it('refuses a list with one such pattern', () => {
    expect(jestGlobs(['**/*.js', '[b-a]'], '/')).toBeUndefined();
    expect(vitestIncludes(['**/*.js', '[b-a]'], '/')).toBeUndefined();
  });
});

describe('a pattern that is slow in `RegExp` (AC7)', () => {
  // Each would take longer than the time limit of a test there.
  const long = `/${'a'.repeat(2_000)}/${'ab'.repeat(1_000)}!`;

  it.each([
    '**/*a*b*c*d*e*f*x',
    '**/*(a|aa)*(a|aa)*(a|ab)x',
    '**/+(*.)+(spec|test).+(ts|js)?(x)',
    `${'**/*a'.repeat(100)}x`,
  ])('is decided at once as a glob: %s', (glob) => {
    expect(jestGlobs([glob], '/')?.(long)).toBe(false);
  });

  it.each(['a*a*a*a*a*a*a*x$', `(?:${'a?'.repeat(1_000)})x$`, `${'.*b'.repeat(500)}x`])(
    'is decided at once as a regular expression: %s',
    (source) => {
      expect(compileRegExp(source)?.(long)).toBe(false);
    },
  );
});

describe('the size of the patterns (AC7)', () => {
  // Each way from one state to another costs time, also when there are few states.
  it.each([
    ['many empty alternatives', `Q(${'|'.repeat(4_900)}){600}`],
    ['many alternatives, repeated', `(?:${'a|'.repeat(100)}b){100}`],
  ])('refuses %s', (_name, source) => {
    expect(compileRegExp(source)).toBeUndefined();
  });

  it('is limited for all patterns that share a budget, not for each alone', () => {
    const one = 'a'.repeat(1_500);
    const budget = newBudget();

    expect([1, 2, 3, 4].map(() => compileRegExp(one, { budget }) !== undefined)).toEqual([
      true,
      true,
      true,
      false,
    ]);
    expect(compileRegExp(one)).toBeDefined();
  });

  it('has room for a long list of common patterns', () => {
    const folders = Array.from({ length: 40 }, (_, i) => `**/folder-${i}/**`);

    expect(vitestExcludes(folders, '/')).toBeDefined();
    expect(
      jestGlobs(
        [
          '**/__tests__/**/*.?([mc])[jt]s?(x)',
          '**/?(*.)+(spec|test).?([mc])[jt]s?(x)',
          ...folders.map((folder) => `!${folder}`),
        ],
        '/',
      ),
    ).toBeDefined();
  });
});

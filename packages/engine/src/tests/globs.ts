// What a list of globs means in Jest and in Vitest (F09 spec, "Reading a configuration"). Both tools
// turn a glob into a regular expression with `picomatch`, and so does this. It is then matched by
// `compileRegExp`, never by `RegExp`. Paths are absolute, with the root of the repository as `/`.
import { posix } from 'node:path';
import picomatch from 'picomatch';
import { type Budget, compileRegExp, isTooLarge, newBudget, type PathMatcher } from './patterns.ts';

interface Glob {
  matches: PathMatcher;
  /** Written with a `!` in front, or as `!(…)` at the start. */
  negated: boolean;
}

/**
 * One glob as `picomatch` reads it, or `undefined` when it is not valid or is refused. `usesPosix` is
 * its option `posix`, which Vitest sets: `[!a]` is then any character except `a`. Nested repetition
 * is allowed, because common globs have it and the matcher is not slow on it.
 */
export function compileGlob(
  glob: string,
  usesPosix: boolean,
  budget: Budget = newBudget(),
): Glob | undefined {
  if (glob === '' || isTooLarge(glob)) return undefined;
  // `picomatch` 4.0.7 reads past the end of such a glob and never stops.
  if (glob.endsWith('\\'.repeat(4))) return undefined;
  // `windows` is set so that the result does not depend on the computer.
  const options = { dot: true, windows: false, posix: usesPosix };
  const { negated, negatedExtglob } = picomatch.parse(glob, options as object);
  // The third argument asks for the source of the expression in place of a `RegExp`.
  const output = picomatch.makeRe(glob, options, true) as unknown as string;
  const whole = `^(?:${output})$`;
  const matches = compileRegExp(negated ? `^(?!${whole}).*$` : whole, { isFromGlob: true, budget });
  return (
    matches && {
      matches: (text) => text !== '' && (text === glob || matches(text)),
      negated: negated || negatedExtglob === true,
    }
  );
}

/** All of them, or `undefined` when one is not valid or is refused. */
function compileAll(
  globs: readonly string[],
  usesPosix: boolean,
  budget: Budget,
): Glob[] | undefined {
  const compiled: Glob[] = [];
  for (const glob of globs) {
    const each = compileGlob(glob, usesPosix, budget);
    if (!each) return undefined;
    compiled.push(each);
  }
  return compiled;
}

const ROOT_DIR = '<rootDir>';

/** Jest takes a backslash for a separator unless it escapes one of these characters. */
const withSlashes = (path: string) => path.replaceAll(/\\(?![$()+.?^{}])/g, '/');

/**
 * `testMatch` of a configuration whose `rootDir` is `root`. The globs are applied in their order, so
 * a `!` takes out what an earlier one matched.
 */
export function jestGlobs(
  globs: readonly string[],
  root: string,
  budget: Budget = newBudget(),
): PathMatcher | undefined {
  const escapedRoot = root.replaceAll(/([!()*?[\\\]{}])/g, '\\$1');
  const compiled = compileAll(
    globs.map((glob) =>
      withSlashes(
        glob.startsWith(ROOT_DIR)
          ? posix.join(escapedRoot, `./${glob.slice(ROOT_DIR.length)}`)
          : glob,
      ),
    ),
    false,
    budget,
  );
  if (!compiled) return undefined;
  const onlyNegated = compiled.every(({ negated }) => negated);
  return (path) => {
    const text = withSlashes(path);
    let kept: boolean | undefined;
    for (const { matches, negated } of compiled) {
      if (matches(text) !== negated) kept = !negated;
    }
    return compiled.length > 0 && (kept ?? onlyNegated);
  };
}

/** The path below `root`, if it is there. */
const below = (path: string, root: string) => {
  const folder = root === '/' ? root : `${root}/`;
  return path.startsWith(folder) ? path.slice(folder.length) : undefined;
};

const isNegated = (glob: string) => glob.startsWith('!') && glob[1] !== '(';

/** Globs as Vitest hands them on, relative to `root`, or `undefined` when one leads out of it. */
function relativeTo(root: string, globs: readonly string[]): string[] | undefined {
  const relative = globs
    .filter((glob) => glob !== '')
    .map((glob) => {
      const inside = glob.length > 1 && glob.endsWith('/') ? glob.slice(0, -1) : glob;
      return posix.isAbsolute(inside) ? posix.relative(root, inside) : posix.normalize(inside);
    });
  return relative.some((glob) => glob === '..' || glob.startsWith('../')) ? undefined : relative;
}

/** `a`, `a/b` and `a/b/c.js` for `a/b/c.js`. */
const upTo = (path: string) =>
  path.split('/').map((_, i, parts) => parts.slice(0, i + 1).join('/'));

/**
 * Whether Vitest opens a folder to look for files: the parts of a glob have to match the parts of
 * the folder one by one, up to a `**`. So `**.test.js` finds no file below the first folder, though
 * the whole glob matches one. `undefined` when a part is refused.
 */
function opensFolder(globs: readonly string[], budget: Budget): PathMatcher | undefined {
  const partsOf = (glob: string) => {
    const { parts } = picomatch.scan(glob, { parts: true });
    return parts?.length ? parts : [glob];
  };
  const compiled: { part: string; matches: PathMatcher }[][] = [];
  for (const parts of globs.map(partsOf)) {
    const matchers = compileAll(parts, true, budget);
    if (!matchers) return undefined;
    compiled.push(matchers.map(({ matches }, i) => ({ part: parts[i] as string, matches })));
  }
  return (folder) => {
    const names = folder.split('/');
    return compiled.some((parts) => {
      for (const [i, name] of names.entries()) {
        const at = parts[i];
        // A part with a slash, as in `{a,b/c}`, is not compared with one folder.
        if (at?.part.includes('/')) return true;
        if (!at?.matches(name)) return false;
        if (at.part === '**') return true;
      }
      return true;
    });
  };
}

/** `exclude` of a configuration. A glob that matches a folder excludes everything in it. */
export function vitestExcludes(
  globs: readonly string[],
  root: string,
  budget: Budget = newBudget(),
): PathMatcher | undefined {
  const relative = relativeTo(
    root,
    globs.filter((glob) => !isNegated(glob)),
  );
  const compiled = relative && compileAll(relative, true, budget);
  return (
    compiled &&
    ((path) =>
      upTo(below(path, root) ?? '').some((each) => compiled.some(({ matches }) => matches(each))))
  );
}

/** `include` of a configuration. A `!` excludes, wherever it is in the list. */
export function vitestIncludes(
  globs: readonly string[],
  root: string,
  budget: Budget = newBudget(),
): PathMatcher | undefined {
  const globsBelow = relativeTo(
    root,
    globs.filter((glob) => !isNegated(glob)),
  );
  const included = globsBelow && compileAll(globsBelow, true, budget);
  const opens = globsBelow && opensFolder(globsBelow, budget);
  // One with two `!` is ignored by Vitest.
  const excluded = vitestExcludes(
    globs.filter(isNegated).map((glob) => glob.slice(1)),
    root,
    budget,
  );
  if (!included || !opens || !excluded) return undefined;
  return (path) => {
    const relative = below(path, root);
    return (
      relative !== undefined &&
      included.some(({ matches }) => matches(relative)) &&
      upTo(relative).slice(0, -1).every(opens) &&
      !excluded(path)
    );
  };
}

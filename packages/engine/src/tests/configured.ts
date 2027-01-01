// Which files the keys of a configuration choose (F09 spec, "Reading a configuration"; FR-23).
// Paths are absolute here, with the root of the repository as `/`.
import { posix } from 'node:path';
import type { Framework } from './find-test-files.ts';
import { jestGlobs, vitestExcludes, vitestIncludes } from './globs.ts';
import { type Budget, compileRegExp, newBudget, type PathMatcher } from './patterns.ts';
import type { ReadConfig } from './read-config.ts';

export interface Configured {
  /** Whether the file is a test. `isDefault` says whether the default patterns match it. */
  chooses: (path: string, isDefault: boolean) => boolean;
  /** Everything that it says could be read and used. */
  isComplete: boolean;
}

const ROOT_DIR = '<rootDir>';

const isWithin = (path: string, folder: string) =>
  path === folder || path.startsWith(folder === '/' ? folder : `${folder}/`);

/** One matcher for all the expressions, or `undefined` when one is not valid or is refused. */
function anyOf(sources: readonly string[], budget: Budget): PathMatcher | undefined {
  const matchers: PathMatcher[] = [];
  for (const source of sources) {
    const matches = compileRegExp(source, { budget });
    if (!matches) return undefined;
    matchers.push(matches);
  }
  return (path) => matchers.some((matches) => matches(path));
}

/**
 * The configuration `config` of a file in `folder`, which is `.` for the root. The configurations of
 * one folder share a `budget`, because a file is matched against all of them.
 */
export function applyConfig(
  config: ReadConfig,
  folder: string,
  framework: Framework,
  budget: Budget = newBudget(),
): Configured {
  const home = posix.join('/', folder);
  let { isComplete } = config;

  /** What `make` gives for the key. Without a result the default holds for it. */
  const use = <T>(key: string, make: (values: readonly string[]) => T | undefined) => {
    const values = config.values.get(key);
    const { left } = budget;
    const made = values && make(values);
    if (values && made === undefined) {
      isComplete = false;
      // What is refused is never matched, so it costs nothing.
      budget.left = left;
    }
    return made;
  };
  /** The folders that the key names from `start`, if none leads out of the folder of the file. */
  const folders = (key: string, start: string) =>
    use(key, (values) => {
      const named = values.map((value) =>
        value.startsWith(ROOT_DIR)
          ? posix.join(start, value.slice(ROOT_DIR.length))
          : posix.resolve(start, value),
      );
      return named.every((each) => isWithin(each, home)) ? named : undefined;
    });

  if (framework === 'vitest') {
    const root = folders('root', home)?.[0] ?? home;
    const dir = folders('dir', root)?.[0] ?? root;
    const included = use('include', (globs) => vitestIncludes(globs, dir, budget));
    const excluded = use('exclude', (globs) => vitestExcludes(globs, dir, budget));
    return {
      isComplete,
      chooses: (path, isDefault) => {
        const file = `/${path}`;
        return isWithin(file, dir) && (included?.(file) ?? isDefault) && !excluded?.(file);
      },
    };
  }

  const rootDir = folders('rootDir', home)?.[0] ?? home;
  const roots = folders('roots', rootDir) ?? [rootDir];
  const ignored = use('testPathIgnorePatterns', (sources) =>
    // The root is written as nothing, so that `<rootDir>/a` does not become `//a`.
    anyOf(
      sources.map((each) => each.replaceAll(ROOT_DIR, rootDir === '/' ? '' : rootDir)),
      budget,
    ),
  );
  // As in Jest, an empty text or list sets nothing, and `<rootDir>` has no meaning in it.
  const hasRegExp = (config.values.get('testRegex') ?? []).join('') !== '';
  const named = [
    use('testMatch', (globs) => jestGlobs(globs, rootDir, budget)),
    hasRegExp ? use('testRegex', (sources) => anyOf(sources, budget)) : undefined,
  ].filter((matches) => matches !== undefined);
  return {
    isComplete,
    chooses: (path, isDefault) => {
      const file = `/${path}`;
      return (
        roots.some((root) => isWithin(file, root)) &&
        (named.length > 0 ? named.some((matches) => matches(file)) : isDefault) &&
        !ignored?.(file)
      );
    },
  };
}

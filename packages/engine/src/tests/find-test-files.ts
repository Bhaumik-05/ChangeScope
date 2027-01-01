// Which files are Jest and Vitest tests (F09 spec, "Finding test files"; FR-23). Nothing is run.
import type { Limitation, TestFile } from '@cs/contracts';
import { compare, fileName, folderOf } from '../git/paths.ts';

export type Framework = 'jest' | 'vitest';

/** A file that is not skipped, with the modules that it imports. */
export interface Candidate {
  path: string;
  package: string;
  modules: readonly string[];
}

/** What a `package.json` says about tests. */
export interface TestManifest {
  dependencies: ReadonlySet<string>;
  /** It has the key `jest`. */
  hasJestKey: boolean;
}

/** The frameworks that a folder sets up. */
interface Setup {
  frameworks: Set<Framework>;
  /** Jest comes from `react-scripts` alone, which looks for tests under `src` only. */
  underSrc: boolean;
  mocha: boolean;
}

// The patterns are our own constants. Those of a repository never become a `RegExp` (NFR-03).
const script = /\.[jt]sx?$/;
const jestName = /^(?:.*\.)?(?:test|spec)\.[jt]sx?$/;
const vitestName = /\.(?:test|spec)\.[jt]sx?$/;
const otherName = /\.(?:test|spec|cy)\.[jt]sx?$/;
const configNames: Record<Framework, RegExp> = {
  jest: /^jest\.config(?:\.[^.]+)?\.(?:[cm]?[jt]s|json)$/,
  vitest: /^vitest\.config(?:\.[^.]+)?\.[cm]?[jt]s$/,
};

const jestModules = ['@jest/globals', 'jest'];
const otherModules = ['mocha', 'node:test', 'cypress', '@playwright/test'];

const imports = ({ modules }: Candidate, names: readonly string[]) =>
  names.some((name) => modules.includes(name));

/** The setup of each folder that has one or that lists `mocha`. */
function readSetups(
  paths: readonly string[],
  manifests: ReadonlyMap<string, TestManifest>,
): Map<string, Setup> {
  const setups = new Map<string, Setup>();
  const setupOf = (folder: string) => {
    const setup = setups.get(folder) ?? { frameworks: new Set(), underSrc: false, mocha: false };
    setups.set(folder, setup);
    return setup;
  };
  for (const path of paths) {
    for (const framework of ['jest', 'vitest'] as const) {
      if (configNames[framework].test(fileName(path))) {
        setupOf(folderOf(path)).frameworks.add(framework);
      }
    }
  }
  for (const [folder, { dependencies, hasJestKey }] of manifests) {
    const scripts = dependencies.has('react-scripts');
    if (hasJestKey || scripts || dependencies.has('jest')) setupOf(folder).frameworks.add('jest');
    if (scripts && !dependencies.has('jest')) setupOf(folder).underSrc = true;
    if (dependencies.has('vitest')) setupOf(folder).frameworks.add('vitest');
    if (dependencies.has('mocha')) setupOf(folder).mocha = true;
  }
  return setups;
}

/** The nearest folder at or above the file whose setup is `wanted`. */
function nearest(
  path: string,
  setups: ReadonlyMap<string, Setup>,
  wanted: (setup: Setup) => boolean,
): { folder: string; setup: Setup } | undefined {
  for (let folder = folderOf(path); ; folder = folderOf(folder)) {
    const setup = setups.get(folder);
    if (setup && wanted(setup)) return { folder, setup };
    if (folder === '.') return undefined;
  }
}

/** Whether the default patterns of the framework match the file. */
function matches(path: string, framework: Framework, setups: ReadonlyMap<string, Setup>): boolean {
  const name = fileName(path);
  if (framework === 'vitest') return vitestName.test(name);
  const found = nearest(path, setups, ({ frameworks }) => frameworks.has('jest'));
  if (found?.setup.underSrc) {
    const src = found.folder === '.' ? 'src/' : `${found.folder}/src/`;
    if (!path.startsWith(src)) return false;
  }
  return jestName.test(name) || path.split('/').slice(0, -1).includes('__tests__');
}

/** The frameworks that the file may belong to, in the order they are tried. */
function frameworksOf(file: Candidate, setups: ReadonlyMap<string, Setup>): Framework[] {
  if (file.modules.includes('vitest')) return ['vitest'];
  if (imports(file, jestModules)) return ['jest'];
  if (imports(file, otherModules)) return [];
  const found = nearest(file.path, setups, ({ frameworks, mocha }) => frameworks.size > 0 || mocha);
  return (['jest', 'vitest'] as const).filter((each) => found?.setup.frameworks.has(each));
}

/**
 * The test files among `files`, sorted by path. `paths` are those that can hold a configuration,
 * and `manifests` has the `package.json` of each folder.
 */
export function findTestFiles(
  files: readonly Candidate[],
  paths: readonly string[],
  manifests: ReadonlyMap<string, TestManifest>,
): { testFiles: (TestFile & { framework: Framework })[]; limitations: Limitation[] } {
  const setups = readSetups(paths, manifests);
  const testFiles: (TestFile & { framework: Framework })[] = [];
  let unsupported = 0;
  for (const file of files) {
    const { path } = file;
    if (!script.test(path) || path.endsWith('.d.ts')) continue;
    const frameworks = frameworksOf(file, setups);
    const framework = frameworks.find((each) => matches(path, each, setups));
    if (framework) testFiles.push({ path, framework, package: file.package });
    else if (frameworks.length === 0 && (otherName.test(path) || imports(file, otherModules))) {
      unsupported += 1;
    }
  }
  return {
    testFiles: testFiles.sort((a, b) => compare(a.path, b.path)),
    limitations:
      unsupported === 0
        ? []
        : [
            {
              code: 'UNSUPPORTED_TEST_FRAMEWORK',
              message: `Files that look like tests but not of Jest or Vitest, so they are never recommended: ${unsupported}.`,
            },
          ],
  };
}

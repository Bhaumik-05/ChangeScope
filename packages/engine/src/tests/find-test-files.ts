// Which files are Jest and Vitest tests (F09 spec, "Finding test files"; FR-23). Nothing is run.
import type { Limitation, TestFile } from '@cs/contracts';
import { compare, fileName, folderOf, testConfigKind } from '../git/paths.ts';
import type { Parsers } from '../parse/grammars.ts';
import { applyConfig, type Configured } from './configured.ts';
import { type Budget, newBudget } from './patterns.ts';
import { type ReadConfig, readConfigText, readJestKey, unread } from './read-config.ts';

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
  /** The value of its key `jest`. Without the key, this is not there. */
  jestKey?: unknown;
}

/** A file that is named as a test configuration. */
export interface TestConfigFile {
  path: string;
  /** Not there when the file was too large to be read. */
  text?: string;
}

/** The frameworks that a folder sets up. */
interface Setup {
  frameworks: Set<Framework>;
  /** Jest comes from `react-scripts` alone, which looks for tests under `src` only. */
  underSrc: boolean;
  mocha: boolean;
  /** Of each framework, the configurations in the folder. Matching one is enough. */
  configs: Record<Framework, Configured[]>;
  /** What the patterns of these configurations may still cost. */
  budgets: Record<Framework, Budget>;
}

// The patterns are our own constants. Those of a repository never become a `RegExp` (NFR-03).
const script = /\.[jt]sx?$/;
const jestName = /^(?:.*\.)?(?:test|spec)\.[jt]sx?$/;
const vitestName = /\.(?:test|spec)\.[jt]sx?$/;
const otherName = /\.(?:test|spec|cy)\.[jt]sx?$/;

const jestModules = ['@jest/globals', 'jest'];
const otherModules = ['mocha', 'node:test', 'cypress', '@playwright/test'];

const imports = ({ modules }: Candidate, names: readonly string[]) =>
  names.some((name) => modules.includes(name));

/**
 * The setup of each folder that has one or that lists `mocha`, and the paths of the configurations
 * that could not be read fully.
 */
function readSetups(
  files: readonly TestConfigFile[],
  manifests: ReadonlyMap<string, TestManifest>,
  parsers: Parsers,
): { setups: Map<string, Setup>; notRead: string[] } {
  const setups = new Map<string, Setup>();
  const notRead: string[] = [];
  const setupOf = (folder: string) => {
    const setup: Setup = setups.get(folder) ?? {
      frameworks: new Set(),
      underSrc: false,
      mocha: false,
      configs: { jest: [], vitest: [] },
      budgets: { jest: newBudget(), vitest: newBudget() },
    };
    setups.set(folder, setup);
    return setup;
  };
  const add = (path: string, framework: Framework, config: ReadConfig) => {
    const folder = folderOf(path);
    const configured = applyConfig(config, folder, framework, setupOf(folder).budgets[framework]);
    setupOf(folder).frameworks.add(framework);
    setupOf(folder).configs[framework].push(configured);
    if (!configured.isComplete) notRead.push(path);
  };

  // In a fixed order, because the first ones take from the budget first.
  const kinds = files
    .map((file) => ({ ...file, kind: testConfigKind(fileName(file.path)) }))
    .sort((a, b) => compare(a.path, b.path));
  const withVitest = new Set(
    kinds.filter(({ kind }) => kind === 'vitest').map(({ path }) => folderOf(path)),
  );
  for (const { path, text, kind } of kinds) {
    const folder = folderOf(path);
    if (kind === 'workspace') notRead.push(path);
    // Vitest reads this one only when it has none of its own.
    if (kind === undefined || kind === 'workspace' || (kind === 'vite' && withVitest.has(folder))) {
      continue;
    }
    const framework = kind === 'jest' ? 'jest' : 'vitest';
    const config = text === undefined ? unread : readConfigText(path, text, framework, parsers);
    const listsVitest = manifests.get(folder)?.dependencies.has('vitest') === true;
    // Most projects with Vite have no tests in it, so what is not known to be one is no setup.
    if (kind === 'vite' && !config.hasTest && (config.isComplete || !listsVitest)) continue;
    add(path, framework, config);
  }
  for (const [folder, manifest] of manifests) {
    const { dependencies } = manifest;
    if ('jestKey' in manifest) {
      add(
        folder === '.' ? 'package.json' : `${folder}/package.json`,
        'jest',
        readJestKey(manifest.jestKey),
      );
    }
    const scripts = dependencies.has('react-scripts');
    if (scripts || dependencies.has('jest')) setupOf(folder).frameworks.add('jest');
    if (scripts && !dependencies.has('jest')) setupOf(folder).underSrc = true;
    if (dependencies.has('vitest')) setupOf(folder).frameworks.add('vitest');
    if (dependencies.has('mocha')) setupOf(folder).mocha = true;
  }
  return { setups, notRead };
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
function matchesDefaults(
  path: string,
  framework: Framework,
  setups: ReadonlyMap<string, Setup>,
): boolean {
  const name = fileName(path);
  if (framework === 'vitest') return vitestName.test(name);
  const found = nearest(path, setups, ({ frameworks }) => frameworks.has('jest'));
  if (found?.setup.underSrc) {
    const src = found.folder === '.' ? 'src/' : `${found.folder}/src/`;
    if (!path.startsWith(src)) return false;
  }
  return jestName.test(name) || path.split('/').slice(0, -1).includes('__tests__');
}

/** Whether the file is a test of the framework, by the nearest configurations or the defaults. */
function matches(path: string, framework: Framework, setups: ReadonlyMap<string, Setup>): boolean {
  const isDefault = matchesDefaults(path, framework, setups);
  const found = nearest(path, setups, ({ configs }) => configs[framework].length > 0);
  if (!found) return isDefault;
  return found.setup.configs[framework].some(({ chooses }) => chooses(path, isDefault));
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
 * The test files among `files`, sorted by path. `configs` are the files that are named as a test
 * configuration, and `manifests` has the `package.json` of each folder.
 */
export function findTestFiles(
  files: readonly Candidate[],
  configs: readonly TestConfigFile[],
  manifests: ReadonlyMap<string, TestManifest>,
  parsers: Parsers,
): { testFiles: (TestFile & { framework: Framework })[]; limitations: Limitation[] } {
  const { setups, notRead } = readSetups(configs, manifests, parsers);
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
    limitations: [
      ...notRead.sort(compare).map((path) => ({
        code: 'TEST_CONFIG_NOT_READ',
        message:
          'The test configuration could not be read fully. The default patterns are used for the rest, so test files can be missing or too many.',
        path,
      })),
      ...(unsupported === 0
        ? []
        : [
            {
              code: 'UNSUPPORTED_TEST_FRAMEWORK',
              message: `Files that look like tests but not of Jest or Vitest, so they are never recommended: ${unsupported}.`,
            },
          ]),
    ],
  };
}

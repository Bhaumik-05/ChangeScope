// The role of a file, with its evidence (F02 spec, "Roles"; FR-06). A folder name is never evidence.
import type { Layer } from '@cs/contracts';
import type { Framework } from '../tests/find-test-files.ts';
import { fileName, isConfigName, parsableTypes } from './paths.ts';
import type { Signals } from './signals.ts';

// The module sets are data: extending one changes no rule.

export const clientModules: ReadonlySet<string> = new Set([
  'react',
  'react-dom',
  'react-router',
  'react-router-dom',
  'react-redux',
  '@reduxjs/toolkit',
]);

export const serverModules: ReadonlySet<string> = new Set(['express', 'mongoose', 'mongodb']);

const testModules: ReadonlySet<string> = new Set([
  'vitest',
  'jest',
  '@jest/globals',
  'mocha',
  'node:test',
  'cypress',
  '@playwright/test',
]);

const isTestModule = (name: string) =>
  testModules.has(name) || name.startsWith('@testing-library/');

type Role =
  | 'react-client'
  | 'browser-markup'
  | 'browser-style'
  | 'express-server'
  | 'mongoose-model'
  | 'test'
  | 'shared-module'
  | 'config'
  | 'unclassified';

const layers: Record<Role, Layer> = {
  'react-client': 'client',
  'browser-markup': 'client',
  'browser-style': 'client',
  'express-server': 'server',
  'mongoose-model': 'server',
  test: 'test',
  'shared-module': 'shared',
  config: 'unclassified',
  unclassified: 'unclassified',
};

export const layerOfRole = (role: Role): Layer => layers[role];

/** What the manifest of a file's package says. */
export interface PackageInfo {
  layer: Layer;
  /** The client and server modules that it lists. */
  modules: string[];
}

export interface Assigned {
  role: Role;
  roleEvidence: string[];
}

const hintNames: ReadonlySet<string> = new Set([
  'client',
  'server',
  'shared',
  'common',
  'test',
  'tests',
  '__tests__',
]);

function hintsOf(path: string): string[] {
  const folders = path.split('/').slice(0, -1);
  return [...new Set(folders.filter((name) => hintNames.has(name)))].map(
    (name) => `hint:folder:${name}`,
  );
}

/** The ten rules in order; the first that applies decides. */
function decide(
  path: string,
  fileType: string,
  signals: Signals | undefined,
  folder: string,
  info: PackageInfo | undefined,
  framework: Framework | undefined,
): Assigned {
  const assigned = (role: Role, roleEvidence: string[] = []) => ({ role, roleEvidence });
  const name = fileName(path);
  // 1
  if (isConfigName(name)) return assigned('config', [`filename:${name}`]);
  if (!parsableTypes.has(fileType)) return assigned('unclassified');

  const modules = signals?.modules ?? [];
  const imported = (matches: (module: string) => boolean) =>
    modules.filter(matches).map((module) => `import:${module}`);

  // 2
  const tests = imported(isTestModule);
  const named = ['test', 'spec']
    .filter((kind) => name.includes(`.${kind}.`))
    .map((kind) => `filename:*.${kind}.*`);
  if (tests.length + named.length > 0) return assigned('test', [...tests, ...named]);
  if (framework) return assigned('test', [`test-file:${framework}`]);

  // 3
  const client = imported((module) => clientModules.has(module));
  const server = imported((module) => serverModules.has(module));
  if (client.length > 0 && server.length > 0) {
    return assigned(
      'unclassified',
      imported((module) => clientModules.has(module) || serverModules.has(module)),
    );
  }
  // 4
  if (signals && modules.includes('mongoose') && (signals.callsModel || signals.constructsSchema)) {
    return assigned('mongoose-model', [
      'import:mongoose',
      ...(signals.callsModel ? ['calls:model'] : []),
      ...(signals.constructsSchema ? ['constructs:Schema'] : []),
    ]);
  }
  // 5 and 6
  if (server.length > 0) return assigned('express-server', server);
  if (client.length > 0) return assigned('react-client', client);

  const listed = info?.modules ?? [];
  const dependencies = (set: ReadonlySet<string>) =>
    listed.filter((module) => set.has(module)).map((module) => `dependency:${module}@${folder}`);
  // 7
  if (info?.layer === 'client') {
    const role =
      fileType === 'html'
        ? 'browser-markup'
        : fileType === 'css'
          ? 'browser-style'
          : 'react-client';
    return assigned(role, dependencies(clientModules).sort());
  }
  // 8
  if (info?.layer === 'server' && fileType !== 'html' && fileType !== 'css') {
    return assigned('express-server', dependencies(serverModules).sort());
  }
  // 9
  if (info?.layer === 'shared') return assigned('shared-module', ['consumers:client,server']);
  // 10
  return assigned(
    'unclassified',
    [...dependencies(clientModules), ...dependencies(serverModules)].sort(),
  );
}

/**
 * The role of a file that is not skipped. `signals` is what a script file holds, and `framework`
 * that of a test file (F09).
 */
export function assignRole(
  path: string,
  fileType: string,
  signals: Signals | undefined,
  folder: string,
  info: PackageInfo | undefined,
  framework?: Framework,
): Assigned {
  const { role, roleEvidence } = decide(path, fileType, signals, folder, info, framework);
  return { role, roleEvidence: [...roleEvidence, ...hintsOf(path)] };
}

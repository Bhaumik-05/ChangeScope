// What F02 reads from the `package.json` files. They are read as data and nothing is run (NFR-01).
import type { Layer, Limitation } from '@cs/contracts';
import type { TestManifest } from '../tests/find-test-files.ts';
import { compare, folderOf } from './paths.ts';
import { clientModules, type PackageInfo, serverModules } from './roles.ts';

const dependencyFields = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
];

// A string is matched first, so nothing inside one is taken for a comment or a comma. The closing
// quote and `*/` are optional to keep the scan linear on a file that never closes them.
const comments = /"[^"\\]*(?:\\[\s\S][^"\\]*)*"?|\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)/g;
const trailingCommas = /"[^"\\]*(?:\\[\s\S][^"\\]*)*"?|,(?<=[^[{,\s]\s*,)(?=\s*[\]}])/g;

/**
 * JSON with an optional byte order mark, comments and trailing commas, as `tsconfig.json` allows.
 * `undefined` when the text is not that.
 */
export function readJson(text: string): unknown {
  const plain = text
    .replace(/^\uFEFF/, '')
    .replace(comments, (found) => {
      if (found.startsWith('"')) return found;
      // A block comment that never closes stays, so the text is not accepted.
      return found.startsWith('/*') && !found.endsWith('*/') ? found : ' ';
    })
    .replace(trailingCommas, (found) => (found === ',' ? '' : found));
  try {
    return JSON.parse(plain);
  } catch {
    return undefined;
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

interface Manifest {
  path: string;
  folder: string;
  name: string | undefined;
  dependencies: Set<string>;
  jestKey?: unknown;
}

/** The layer that the manifest's own dependencies give, before its consumers are looked at. */
function ownSide({ dependencies }: Manifest): 'client' | 'server' | 'both' | 'neither' {
  const names = [...dependencies];
  const client = names.some((name) => clientModules.has(name));
  const server = names.some((name) => serverModules.has(name));
  if (client) return server ? 'both' : 'client';
  return server ? 'server' : 'neither';
}

/**
 * The packages of the manifests, sorted by folder, each with its layer. A package is `shared` only
 * on positive evidence: a client and a server package both depend on its name.
 */
export function readManifests(files: readonly { path: string; text: string }[]): {
  packages: { folder: string; layer: Layer }[];
  /** By folder, what the roles of its files need. */
  info: Map<string, PackageInfo>;
  /** By folder, what finding the test files needs. */
  tests: Map<string, TestManifest>;
  limitations: Limitation[];
} {
  const limitations: Limitation[] = [];
  const manifests = files.map(({ path, text }): Manifest => {
    const json = readJson(text);
    if (json === undefined) {
      limitations.push({
        code: 'CONFIG_NOT_READ',
        message: 'The file is not valid JSON and was not read.',
        path,
      });
    }
    const fields = isObject(json) ? json : {};
    return {
      path,
      folder: folderOf(path),
      name: typeof fields.name === 'string' ? fields.name : undefined,
      dependencies: new Set(
        dependencyFields.flatMap((field) => {
          const listed = fields[field];
          return isObject(listed) ? Object.keys(listed) : [];
        }),
      ),
      ...(Object.hasOwn(fields, 'jest') && { jestKey: fields.jest }),
    };
  });
  manifests.sort((a, b) => compare(a.folder, b.folder));

  // A name that two packages share says nothing about which of them is meant.
  const names = new Map<string, number>();
  for (const { name, path } of manifests) {
    if (name === undefined) continue;
    const seen = (names.get(name) ?? 0) + 1;
    names.set(name, seen);
    if (seen === 2) {
      limitations.push({
        code: 'DUPLICATE_PACKAGE_NAME',
        message: 'Another package has the same name, so the name is not used.',
        path,
      });
    }
  }

  const consumedBy = (side: 'client' | 'server') =>
    new Set(
      manifests
        .filter((manifest) => ownSide(manifest) === side)
        .flatMap((manifest) => [...manifest.dependencies]),
    );
  const byClient = consumedBy('client');
  const byServer = consumedBy('server');

  const layerOf = (manifest: Manifest): Layer => {
    const side = ownSide(manifest);
    if (side === 'client' || side === 'server') return side;
    const { name } = manifest;
    const shared =
      side === 'neither' &&
      name !== undefined &&
      names.get(name) === 1 &&
      byClient.has(name) &&
      byServer.has(name);
    return shared ? 'shared' : 'unclassified';
  };

  const packages = manifests.map((manifest) => ({
    folder: manifest.folder,
    layer: layerOf(manifest),
  }));
  return {
    packages,
    info: new Map(
      manifests.map((manifest) => {
        const modules = [...manifest.dependencies].filter(
          (name) => clientModules.has(name) || serverModules.has(name),
        );
        return [manifest.folder, { layer: layerOf(manifest), modules }];
      }),
    ),
    tests: new Map(manifests.map((manifest) => [manifest.folder, manifest])),
    limitations,
  };
}

import { posix } from 'node:path';
import type { Limitation } from '@cs/contracts';
import ts from 'typescript';
import type { ConfigFile } from './types.ts';

/** What a `tsconfig.json` or `jsconfig.json` says about modules, with repository paths. */
export interface Settings {
  baseUrl?: string;
  /** `paths`, and the folder of the configuration that writes them. */
  paths?: { folder: string; map: [pattern: string, targets: string[]][] };
  files?: string[];
  include?: RegExp[];
  exclude?: RegExp[];
}

export interface Project extends Settings {
  /** The configurations named in `references`, which `extends` does not pass on. */
  references: string[];
}

export interface Manifest {
  folder: string;
  name?: string;
  main?: string;
  exports?: unknown;
  /** The packages listed in a dependency field. */
  dependencies: Set<string>;
  /** Whether it has a dependency field at all. */
  hasDependencies: boolean;
}

export interface Configs {
  /** The configuration at a path; one that cannot be read has no settings. */
  projects: ReadonlyMap<string, Project>;
  manifests: readonly Manifest[];
  limitations: Limitation[];
}

type Data = Record<string, unknown>;

const isData = (value: unknown): value is Data =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const data = (value: unknown): Data => (isData(value) ? value : {});
const texts = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((each) => typeof each === 'string') : [];

const dependencyFields = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
];

/** `include` and `exclude`: `*`, `**` and `?`, and a folder for everything in it. */
function matcher(folder: string, written: string): RegExp {
  let pattern = posix.join(folder, written).replace(/\/$/, '');
  const last = posix.basename(pattern);
  if (!/[*?]/.test(last) && !posix.extname(last)) pattern = posix.join(pattern, '**/*');
  const source = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\/|\*\*|\*|\?/g, (wildcard) => {
      if (wildcard === '**/') return '(?:.*/)?';
      if (wildcard === '**') return '.*';
      return wildcard === '*' ? '[^/]*' : '[^/]';
    });
  return new RegExp(`^${source}$`);
}

/**
 * Reads every configuration as data: nothing of it is run. What `extends` names is looked for only
 * among the supplied files.
 */
export function readConfigs(configs: readonly ConfigFile[]): Configs {
  const byPath = new Map(configs.map((config) => [config.path, config.text]));
  const limitations = new Map<string, Limitation>();
  const notRead = (path: string, message: string) => {
    limitations.set(path, { code: 'CONFIG_NOT_READ', message, path });
  };

  const manifests: Manifest[] = [];
  for (const path of [...byPath.keys()].sort()) {
    if (posix.basename(path) !== 'package.json') continue;
    let written: unknown;
    try {
      written = JSON.parse((byPath.get(path) ?? '').replace(/^\uFEFF/, ''));
    } catch {
      notRead(path, 'This package.json cannot be parsed.');
      continue;
    }
    const { name, main, exports } = data(written);
    manifests.push({
      hasDependencies: dependencyFields.some((field) => isData(data(written)[field])),
      folder: posix.dirname(path),
      ...(typeof name === 'string' && { name }),
      ...(typeof main === 'string' && { main }),
      ...(exports !== undefined && { exports }),
      dependencies: new Set(
        dependencyFields.flatMap((field) => Object.keys(data(data(written)[field]))),
      ),
    });
  }

  /** The file that `extends` names: a path, or a file of a package of the repository. */
  function extended(from: string, specifier: string): string | undefined {
    let written: string | undefined;
    if (/^\.\.?(\/|$)/.test(specifier)) written = posix.join(posix.dirname(from), specifier);
    else {
      const holder = manifests.find((m) => m.name && specifier.startsWith(`${m.name}/`));
      if (holder?.name) {
        written = posix.join(holder.folder, specifier.slice(holder.name.length + 1));
      }
    }
    return [written, `${written}.json`].find((path) => path !== undefined && byPath.has(path));
  }

  function read(path: string, open: Set<string>): Project {
    const none: Project = { references: [] };
    const parsed = ts.parseConfigFileTextToJson(path, byPath.get(path) ?? '');
    if (parsed.error || !isData(parsed.config)) {
      notRead(path, 'This configuration cannot be parsed.');
      return none;
    }
    const config: Data = parsed.config;
    const folder = posix.dirname(path);

    let inherited: Settings = {};
    const bases = typeof config.extends === 'string' ? [config.extends] : texts(config.extends);
    open.add(path);
    for (const specifier of bases) {
      const base = extended(path, specifier);
      if (base === undefined) {
        notRead(path, 'It extends a file that is not in the repository.');
      } else if (!open.has(base)) {
        const { references, ...settings } = read(base, open);
        inherited = { ...inherited, ...settings };
      }
    }
    open.delete(path);

    const { baseUrl, paths } = data(config.compilerOptions);
    const { files, include, exclude, references } = config;
    return {
      ...inherited,
      ...(typeof baseUrl === 'string' && { baseUrl: posix.join(folder, baseUrl) }),
      ...(isData(paths) && {
        paths: {
          folder,
          map: Object.entries(paths).map(([key, value]): [string, string[]] => [key, texts(value)]),
        },
      }),
      ...(Array.isArray(files) && { files: texts(files).map((f) => posix.join(folder, f)) }),
      ...(Array.isArray(include) && { include: texts(include).map((p) => matcher(folder, p)) }),
      ...(Array.isArray(exclude) && { exclude: texts(exclude).map((p) => matcher(folder, p)) }),
      references: (Array.isArray(references) ? references : []).flatMap((reference) => {
        const { path: to } = data(reference);
        if (typeof to !== 'string') return [];
        const written = posix.join(folder, to);
        return [written.endsWith('.json') ? written : posix.join(written, 'tsconfig.json')];
      }),
    };
  }

  const projects = new Map<string, Project>();
  for (const path of [...byPath.keys()].sort()) {
    if (!/^[tj]sconfig.*\.json$/.test(posix.basename(path))) continue;
    projects.set(path, read(path, new Set()));
  }

  return { projects, manifests, limitations: [...limitations.values()] };
}

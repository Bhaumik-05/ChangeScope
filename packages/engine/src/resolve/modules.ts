import { isBuiltin } from 'node:module';
import { posix } from 'node:path';
import type { Configs, Manifest, Project, Settings } from './config.ts';

/** What a specifier names. */
export type Module =
  | { kind: 'script'; path: string }
  /** A file of the tree that is not a script, such as a stylesheet. */
  | { kind: 'other' }
  | { kind: 'external' }
  /** `candidates` are the files that it could be. */
  | { kind: 'unresolved'; reason: string; candidates: string[] };

export interface Tree {
  scripts: ReadonlySet<string>;
  /** Every file of the tree. */
  files: ReadonlySet<string>;
  /** The files that are not read, and why nothing is linked to them. */
  blocked: ReadonlyMap<string, 'skipped-target' | 'no-entity'>;
  configs: Configs;
}

const extensions = ['.ts', '.tsx', '.js', '.jsx'];
const external: Module = { kind: 'external' };
const notFound: Module = { kind: 'unresolved', reason: 'module-not-found', candidates: [] };

/** The folders above a file, the nearest first. */
function foldersAbove(path: string): string[] {
  const folders = [posix.dirname(path)];
  for (let folder = folders[0] ?? '.'; folder !== '.'; ) {
    folder = posix.dirname(folder);
    folders.push(folder);
  }
  return folders;
}

/** What `*` stands for when a specifier fits a pattern; nothing when it does not fit. */
function starOf(pattern: string, specifier: string): string | undefined {
  const [start = '', end] = pattern.split('*');
  if (end === undefined) return pattern === specifier ? '' : undefined;
  const fits = specifier.length >= start.length + end.length;
  return fits && specifier.startsWith(start) && specifier.endsWith(end)
    ? specifier.slice(start.length, specifier.length - end.length)
    : undefined;
}

/** The pattern that fits a specifier best: the one with the longest start. */
function bestMatch<T>(entries: readonly [string, T][], specifier: string) {
  let best: { length: number; star: string; value: T } | undefined;
  for (const [pattern, value] of entries) {
    const star = starOf(pattern, specifier);
    if (star === undefined) continue;
    const starAt = pattern.indexOf('*');
    const length = starAt === -1 ? Number.POSITIVE_INFINITY : starAt;
    if (!best || length > best.length) best = { length, star, value };
  }
  return best;
}

/** The targets written in `exports`, in the order of the conditions. */
function targetsOf(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (typeof value !== 'object' || value === null) return [];
  return Object.values(value).flatMap(targetsOf);
}

/**
 * The file that a specifier names, resolved in the order of the F04 spec: relative path, alias,
 * package of the repository, external. Nothing is read but what is given.
 */
export function moduleResolver({ scripts, files, blocked, configs }: Tree) {
  const found = new Map<string, Module>();

  /** A path as written, then with each extension, then the `index` of the folder. */
  function fileAt(path: string): Module | undefined {
    const written = path.replace(/\/$/, '');
    const stem = written.replace(/\.jsx?$/, '');
    const file = [
      written,
      ...extensions.map((extension) => written + extension),
      ...extensions.map((extension) => posix.join(written, `index${extension}`)),
      // A written `.js` or `.jsx` also matches the TypeScript file.
      ...(stem === written ? [] : [`${stem}.ts`, `${stem}.tsx`]),
    ].find((candidate) => scripts.has(candidate) || blocked.has(candidate));
    if (file !== undefined) {
      const reason = blocked.get(file);
      return reason
        ? { kind: 'unresolved', reason, candidates: [] }
        : { kind: 'script', path: file };
    }
    return files.has(written) ? { kind: 'other' } : undefined;
  }

  const firstFile = (paths: readonly string[]) => {
    for (const path of paths) {
      const module = fileAt(path);
      if (module) return module;
    }
    return undefined;
  };

  function covers(project: Project, path: string): boolean {
    if (project.files?.includes(path)) return true;
    // With neither `files` nor `include`, everything below the configuration is included.
    if (!project.include) return !project.files;
    const matches = (pattern: RegExp) => pattern.test(path);
    return project.include.some(matches) && !project.exclude?.some(matches);
  }

  /** The settings of a configuration for a file, which a referenced one may give. */
  function settingsFor(config: string, from: string, seen: Set<string>): Settings | undefined {
    seen.add(config);
    const project = configs.projects.get(config);
    for (const reference of project?.references ?? []) {
      const referenced = configs.projects.get(reference);
      if (!referenced || seen.has(reference)) continue;
      if (referenced.references.length > 0) {
        const deeper = settingsFor(reference, from, seen);
        if (deeper !== referenced) return deeper;
      }
      if (covers(referenced, from)) return referenced;
    }
    return project;
  }

  function alias(from: string, specifier: string): Module | undefined {
    for (const folder of foldersAbove(from)) {
      const config = ['tsconfig.json', 'jsconfig.json']
        .map((name) => posix.join(folder, name))
        .find((path) => configs.projects.has(path));
      if (config === undefined) continue;
      const settings = settingsFor(config, from, new Set());
      if (!settings) return undefined;
      const { baseUrl, paths } = settings;
      const match = paths && bestMatch(paths.map, specifier);
      if (paths && match) {
        const base = baseUrl ?? paths.folder;
        return firstFile(match.value.map((to) => posix.join(base, to.replace('*', match.star))));
      }
      return baseUrl === undefined ? undefined : fileAt(posix.join(baseUrl, specifier));
    }
    return undefined;
  }

  /** The file of a package of the repository that a subpath, `.` or `./x`, names. */
  function inPackage({ folder, main, exports }: Manifest, subpath: string): Module {
    const at = (path: string) => fileAt(posix.join(folder, path));
    if (exports === undefined) {
      const module = subpath === '.' ? at(main ?? '.') : at(subpath);
      return module ?? notFound;
    }
    const keyed =
      typeof exports === 'object' &&
      exports !== null &&
      Object.keys(exports).some((key) => key.startsWith('.'));
    const match = bestMatch(
      Object.entries(keyed ? (exports as object) : { '.': exports }),
      subpath,
    );
    const targets = targetsOf(match?.value).map((to) => to.replace('*', match?.star ?? ''));
    return firstFile(targets.map((to) => posix.join(folder, to))) ?? notFound;
  }

  function bare(from: string, specifier: string): Module {
    const parts = specifier.split('/');
    const name = parts.slice(0, specifier.startsWith('@') ? 2 : 1).join('/');
    const named = configs.manifests.filter((manifest) => manifest.name === name);
    const [only, ...others] = named;
    if (only) {
      const subpath = ['.', specifier.slice(name.length + 1)].filter(Boolean).join('/');
      if (others.length === 0) return inPackage(only, subpath);
      const candidates = named.flatMap((manifest) => {
        const module = inPackage(manifest, subpath);
        return module.kind === 'script' ? [module.path] : [];
      });
      return { kind: 'unresolved', reason: 'ambiguous', candidates };
    }
    const above = new Set(foldersAbove(from));
    const listed = configs.manifests.some((m) => above.has(m.folder) && m.dependencies.has(name));
    return listed || isBuiltin(specifier) ? external : notFound;
  }

  function resolve(from: string, specifier: string): Module {
    if (/^\.\.?(\/|$)/.test(specifier)) {
      return fileAt(posix.join(posix.dirname(from), specifier)) ?? notFound;
    }
    return alias(from, specifier) ?? bare(from, specifier);
  }

  return (from: string, specifier: string): Module => {
    const key = JSON.stringify([from, specifier]);
    const held = found.get(key);
    if (held) return held;
    const module = resolve(from, specifier);
    found.set(key, module);
    return module;
  };
}

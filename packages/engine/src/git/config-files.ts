// The configuration files that are handed to the resolvers (FR-06). F02 only finds them: resolving
// `extends` and `references` is F04's, and no compiler is used here.
import type { Limitation } from '@cs/contracts';
import { readJson } from './manifests.ts';
import { compare, fileName, folderOf } from './paths.ts';
import type { SkipReason, TreeEntry } from './skip.ts';

/** How far a chain of `extends` and `references` is followed from a file with a config name. */
const maxDepth = 10;

export interface ReadFile {
  path: string;
  text: string;
  /** Whether the stored bytes are UTF-8. */
  valid: boolean;
}

/** The path that `target` names from `folder`, or `undefined` when it leaves the repository. */
function resolvePath(folder: string, target: string): string | undefined {
  const parts = folder === '.' ? [] : folder.split('/');
  for (const segment of target.split('/')) {
    if (segment === '' || segment === '.') continue;
    if (segment !== '..') parts.push(segment);
    else if (parts.pop() === undefined) return undefined;
  }
  return parts.join('/');
}

/**
 * The targets of `extends` and `references` that may be followed. A bare name in `extends` is a
 * package. A `references` path is always relative to the folder of its file, unless it is absolute.
 */
function targetsOf(json: unknown): { target: string; extended: boolean }[] {
  const fields = (json ?? {}) as { extends?: unknown; references?: unknown };
  const extended: unknown[] = [fields.extends].flat();
  const referenced = Array.isArray(fields.references)
    ? fields.references.map((reference) => (reference as { path?: unknown } | null)?.path)
    : [];
  const dotted = (value: unknown): value is string =>
    typeof value === 'string' && /^\.\.?[\\/]/.test(value);
  const relative = (value: unknown): value is string =>
    typeof value === 'string' && value !== '' && !/^([\\/]|[a-z]:)/i.test(value);
  // TypeScript reads a backslash in these paths as a slash.
  const slashed = (target: string) => target.replaceAll('\\', '/');
  return [
    ...extended.filter(dotted).map((target) => ({ target: slashed(target), extended: true })),
    ...referenced.filter(relative).map((target) => ({ target: slashed(target), extended: false })),
  ];
}

/**
 * The `roots` and every file they reach, breadth first, so each is taken at its smallest depth and a
 * cycle stops. A target that is not tracked or is skipped is left out without a word, unless it is
 * too large.
 */
export async function readConfigFiles(
  roots: readonly ReadFile[],
  entries: readonly TreeEntry[],
  reasons: ReadonlyMap<string, SkipReason>,
  maxFileBytes: number,
  read: (entries: TreeEntry[]) => Promise<ReadFile[]>,
): Promise<{ files: ReadFile[]; limitations: Limitation[] }> {
  const tracked = new Map(entries.map((entry) => [entry.path, entry]));
  const seen = new Set(roots.map((file) => file.path));
  const files: ReadFile[] = [];
  const limitations: Limitation[] = [];
  const notRead = (path: string, why: string) =>
    limitations.push({ code: 'CONFIG_NOT_READ', message: why, path });

  let level = [...roots];
  for (let depth = 0; level.length > 0; depth += 1) {
    const next: TreeEntry[] = [];
    for (const file of level) {
      files.push(file);
      const json = readJson(file.text);
      // A manifest that is not JSON is already reported with the manifests.
      if (json === undefined && fileName(file.path) !== 'package.json') {
        notRead(file.path, 'The file is not valid JSON and nothing was followed from it.');
      }
      for (const { target, extended } of targetsOf(json)) {
        const named = extended || target.endsWith('.json') ? target : `${target}/tsconfig.json`;
        const path = resolvePath(folderOf(file.path), named);
        if (path === undefined) continue;
        const entry = tracked.get(path) ?? (extended ? tracked.get(`${path}.json`) : undefined);
        if (entry === undefined || seen.has(entry.path)) continue;
        const reason = reasons.get(entry.path);
        if (reason !== undefined && reason !== 'oversized') continue;
        seen.add(entry.path);
        // A file of another type has no skip reason for its size, but is read here.
        if (reason === 'oversized' || entry.size > maxFileBytes) {
          notRead(entry.path, `The file is larger than ${maxFileBytes} bytes and was not read.`);
        } else if (depth === maxDepth) {
          notRead(entry.path, `The file is more than ${maxDepth} steps away and was not read.`);
        } else {
          next.push(entry);
        }
      }
    }
    level = next.length > 0 ? await read(next) : [];
  }
  return { files: files.sort((a, b) => compare(a.path, b.path)), limitations };
}

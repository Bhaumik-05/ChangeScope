export interface KeyParts {
  package: string;
  path: string;
  kind: string;
  qualifiedName: string;
}

const ENCODED = { '%': '%25', '|': '%7C', '#': '%23' } as const;

/** Percent-encodes the characters that the key format uses, so a part cannot be misread. */
export function encodePart(part: string): string {
  return part.replace(/[%|#]/g, (c) => ENCODED[c as keyof typeof ENCODED]);
}

/** `package|path|kind|qualifiedName`: the same in every revision. */
export function entityKey(parts: KeyParts): string {
  return [parts.package, parts.path, parts.kind, parts.qualifiedName].map(encodePart).join('|');
}

/** Unique to one revision. */
export function entityId(commitSha: string, key: string): string {
  return `${commitSha}:${key}`;
}

/** Keys of one file in source order: the first keeps its key, later ones get `#2`, `#3`. */
export function numberDuplicates(keys: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return keys.map((key) => {
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    return count === 1 ? key : `${key}#${count}`;
  });
}

/**
 * The folder of the nearest `package.json` above `path`, or `.` for the root and for none.
 * `packageFolders` are the folders holding a `package.json`, relative to the root, using `/`.
 */
export function packageOf(path: string, packageFolders: Iterable<string>): string {
  const folders = new Set(packageFolders);
  let folder = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '.';
  while (folder !== '.') {
    if (folders.has(folder)) return folder;
    folder = folder.includes('/') ? folder.slice(0, folder.lastIndexOf('/')) : '.';
  }
  return '.';
}

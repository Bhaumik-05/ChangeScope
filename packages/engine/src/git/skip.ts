// Which files of a tree are not read, and why (FR-06, NFR-03).
import type { Limitation } from '@cs/contracts';
import { fileName, fileTypeOf, folderOf, isConfigName, parsableTypes } from './paths.ts';

export type SkipReason =
  | 'symlink'
  | 'submodule'
  | 'node-modules'
  | 'build-output'
  | 'minified'
  | 'oversized'
  | 'file-limit';

export interface Limits {
  /** Files of the six types that are read (SRS §5.1). */
  maxFiles: number;
  /** The largest file that is read (SRS §5.1). */
  maxFileBytes: number;
}

export const defaultLimits: Limits = { maxFiles: 10_000, maxFileBytes: 1_048_576 };

export interface TreeEntry {
  path: string;
  mode: string;
  objectId: string;
  /** In bytes. Not a number for a submodule, which has none. */
  size: number;
}

/** Folders that hold build output, at the root or beside a `package.json`. */
const buildFolders = new Set(['dist', 'build', 'out', 'coverage', '.next']);

function isBuildOutput(path: string, manifestFolders: ReadonlySet<string>): boolean {
  const folders = path.split('/').slice(0, -1);
  return folders.some((name, depth) => {
    if (!buildFolders.has(name)) return false;
    return depth === 0 || manifestFolders.has(folders.slice(0, depth).join('/'));
  });
}

/** The reasons that depend on one file alone, in the order of the spec. */
function reasonOf(
  entry: TreeEntry,
  manifestFolders: ReadonlySet<string>,
  { maxFileBytes }: Limits,
): SkipReason | undefined {
  const { path, mode, size } = entry;
  const name = fileName(path);
  if (mode === '120000') return 'symlink';
  if (mode === '160000') return 'submodule';
  if (path.split('/').includes('node_modules')) return 'node-modules';
  if (isBuildOutput(path, manifestFolders)) return 'build-output';
  if (name.endsWith('.min.js') || name.endsWith('.min.css')) return 'minified';
  // Other files are never read, so their size does not matter.
  const read = parsableTypes.has(fileTypeOf(path)) || isConfigName(name);
  return read && size > maxFileBytes ? 'oversized' : undefined;
}

/**
 * The skipped files among `entries`, which are sorted by path: the file limit takes the first
 * files of the six types that nothing else skips.
 */
export function findSkipped(
  entries: readonly TreeEntry[],
  limits: Limits,
): { reasons: Map<string, SkipReason>; limitations: Limitation[] } {
  // Any tracked manifest counts here, also one that is itself skipped.
  const manifestFolders = new Set(
    entries
      .filter((entry) => fileName(entry.path) === 'package.json')
      .map((entry) => folderOf(entry.path)),
  );
  const reasons = new Map<string, SkipReason>();
  const limitations: Limitation[] = [];
  const overLimit: string[] = [];
  let sources = 0;

  for (const entry of entries) {
    const reason = reasonOf(entry, manifestFolders, limits);
    if (reason !== undefined) {
      reasons.set(entry.path, reason);
      if (reason === 'oversized') {
        limitations.push({
          code: 'FILE_TOO_LARGE',
          message: `The file is larger than ${limits.maxFileBytes} bytes and was not read.`,
          path: entry.path,
        });
      }
    } else if (parsableTypes.has(fileTypeOf(entry.path))) {
      sources += 1;
      if (sources > limits.maxFiles) {
        reasons.set(entry.path, 'file-limit');
        overLimit.push(entry.path);
      }
    }
  }

  if (overLimit.length > 0) {
    limitations.push({
      code: 'FILE_LIMIT_REACHED',
      message: `The limit of ${limits.maxFiles} source files was reached. Skipped: ${overLimit.length}, the first being ${overLimit[0]}.`,
    });
  }
  return { reasons, limitations };
}

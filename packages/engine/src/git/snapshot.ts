import { isUtf8 } from 'node:buffer';
import { ChangeScopeError, type Limitation } from '@cs/contracts';
import { loadParsers } from '../parse/grammars.ts';
import type { SnapshotResult } from '../pipelines/stages.ts';
import { findTestFiles } from '../tests/find-test-files.ts';
import { readConfigFiles } from './config-files.ts';
import { readManifests } from './manifests.ts';
import {
  compare,
  fileName,
  fileTypeOf,
  folderOf,
  isConfigName,
  nulFields,
  packageOf,
  parsableTypes,
  testConfigKind,
  unsupportedTypes,
} from './paths.ts';
import { resolveCommit } from './resolve.ts';
import { assignRole, layerOfRole } from './roles.ts';
import { readGit } from './run.ts';
import { scanScript } from './signals.ts';
import { defaultLimits, findSkipped, type Limits, type TreeEntry } from './skip.ts';

/**
 * Every entry of the commit's tree, so only tracked files, sorted by path. An entry whose path is
 * not UTF-8 is left out and counted.
 */
async function readTree(repositoryPath: string, commitSha: string) {
  const output = await readGit(repositoryPath, [
    'ls-tree',
    '-r',
    '-z',
    '--long',
    '--full-tree',
    commitSha,
  ]);
  const records = nulFields(output);
  // What comes before the path is ASCII, so the record is UTF-8 exactly when the path is.
  const readable = records.filter((record) => isUtf8(record));
  const entries: TreeEntry[] = readable
    // `<mode> <type> <object ID> <size, padded>\t<path>`
    .map((bytes) => {
      const record = bytes.toString('utf8');
      const tab = record.indexOf('\t');
      const [mode = '', , objectId = '', size] = record.slice(0, tab).split(/ +/);
      return { path: record.slice(tab + 1), mode, objectId, size: Number(size) };
    })
    .sort((a, b) => compare(a.path, b.path));
  return { entries, leftOut: records.length - readable.length };
}

/** What the tree as a whole says is not analyzed (NFR-06). */
function typeLimitations(kept: readonly TreeEntry[]): Limitation[] {
  const counts = new Map<string, number>();
  for (const entry of kept) {
    const type = fileTypeOf(entry.path);
    counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  const limitations = unsupportedTypes
    .filter((type) => counts.has(type))
    .map((type) => ({
      code: 'UNSUPPORTED_FILE_TYPE',
      message: `Files of type ${type} are not analyzed: ${counts.get(type)}.`,
    }));
  if (![...parsableTypes].some((type) => counts.has(type))) {
    limitations.push({
      code: 'NO_SUPPORTED_FILES',
      message: 'The revision has no JavaScript, TypeScript, HTML or CSS file to analyze.',
    });
  }
  return limitations;
}

/**
 * The stored bytes of blobs, decoded as UTF-8 and otherwise unchanged: no filter runs, and the
 * byte order mark and line endings stay. Bytes that are not UTF-8 are replaced, and `valid` says
 * so. One Git process reads them all.
 */
async function readTexts(repositoryPath: string, objectIds: string[]) {
  const output = await readGit(
    repositoryPath,
    ['cat-file', '--batch'],
    objectIds.map((objectId) => `${objectId}\n`).join(''),
  );
  let start = 0;
  return objectIds.map(() => {
    // `<object ID> <type> <size>\n<content>\n`, or `<object ID> missing\n`.
    const end = output.indexOf('\n', start);
    const [, type, size] = output.toString('utf8', start, end).split(' ');
    if (type !== 'blob') {
      throw new ChangeScopeError('GIT_FAILED', 'Git could not read a file of the revision.');
    }
    const content = end + 1;
    start = content + Number(size) + 1;
    const bytes = output.subarray(content, content + Number(size));
    return { text: bytes.toString('utf8'), valid: isUtf8(bytes) };
  });
}

/** The files of one commit, read from Git without a checkout (FR-06, FR-07). */
export async function readSnapshot(
  repositoryPath: string,
  commitSha: string,
  options: Partial<Limits> = {},
): Promise<SnapshotResult> {
  const sha = resolveCommit(repositoryPath, commitSha);
  const { entries, leftOut } = await readTree(repositoryPath, sha);

  const limits = { ...defaultLimits, ...options };
  const { reasons, limitations } = findSkipped(entries, limits);
  const kept = entries.filter((entry) => !reasons.has(entry.path));
  const isManifest = (path: string) => fileName(path) === 'package.json';
  const packageFolders = new Set(
    kept.filter((entry) => isManifest(entry.path)).map((entry) => folderOf(entry.path)),
  );
  const isSource = (path: string) => parsableTypes.has(fileTypeOf(path));
  const isConfig = (path: string) => isConfigName(fileName(path));
  const read = async (wanted: TreeEntry[]) => {
    const blobs = await readTexts(
      repositoryPath,
      wanted.map((entry) => entry.objectId),
    );
    return wanted.map((entry, index) => ({
      path: entry.path,
      text: blobs[index]?.text ?? '',
      valid: blobs[index]?.valid ?? true,
    }));
  };
  const texts = await read(kept.filter((entry) => isSource(entry.path) || isConfig(entry.path)));
  const manifests = readManifests(texts.filter((file) => isManifest(file.path)));
  const config = await readConfigFiles(
    texts.filter((file) => isConfig(file.path)),
    entries,
    reasons,
    limits.maxFileBytes,
    read,
  );
  // One that is too large, or over the file limit, is a configuration all the same.
  const testConfigs = entries.filter(
    ({ path }) =>
      testConfigKind(fileName(path)) !== undefined &&
      [undefined, 'oversized', 'file-limit'].includes(reasons.get(path)),
  );
  // The size of a file of another type gives it no skip reason.
  const otherConfigs = await read(
    testConfigs.filter(({ path, size }) => !isSource(path) && size <= limits.maxFileBytes),
  );
  // A file may be both parsed and handed over, so each is reported once.
  const invalid = new Set(
    [...texts, ...config.files, ...otherConfigs]
      .filter((file) => !file.valid)
      .map((file) => file.path),
  );

  const parsers = await loadParsers();
  const sources = new Map(
    texts.filter((file) => isSource(file.path)).map((file) => [file.path, file.text]),
  );
  // Before the roles, because being a test file gives one.
  const signals = new Map(
    [...sources].map(([path, text]) => [path, scanScript(parsers, fileTypeOf(path), text)]),
  );
  const configTexts = new Map([
    ...sources,
    ...otherConfigs.map(({ path, text }) => [path, text] as const),
  ]);
  const tests = findTestFiles(
    [...signals].map(([path, found]) => ({
      path,
      package: packageOf(path, packageFolders),
      modules: found?.modules ?? [],
    })),
    testConfigs.map(({ path }) => {
      const text = configTexts.get(path);
      return text === undefined ? { path } : { path, text };
    }),
    manifests.tests,
    parsers,
  );
  const frameworks = new Map(tests.testFiles.map(({ path, framework }) => [path, framework]));
  const files = entries.map((entry) => {
    const { path } = entry;
    const folder = packageOf(path, packageFolders);
    const fileType = fileTypeOf(path);
    const skipReason = reasons.get(path);
    const assigned = skipReason
      ? { role: 'unclassified' as const, roleEvidence: [] }
      : assignRole(
          path,
          fileType,
          signals.get(path),
          folder,
          manifests.info.get(folder),
          frameworks.get(path),
        );
    return {
      path,
      package: folder,
      fileType,
      ...assigned,
      contentHash: entry.objectId,
      ...(skipReason && { skipReason }),
    };
  });

  return {
    commitSha: sha,
    files,
    parsable: files.flatMap((file) => {
      const text = sources.get(file.path);
      if (text === undefined) return [];
      const { path, package: folder, fileType, role } = file;
      return [{ path, package: folder, layer: layerOfRole(role), fileType, text }];
    }),
    packages: manifests.packages,
    testFiles: tests.testFiles,
    configFiles: config.files.map(({ path, text }) => ({ path, text })),
    limitations: [
      ...(leftOut > 0
        ? [
            {
              code: 'PATH_NOT_UTF8',
              message: `Files left out because their path is not valid UTF-8: ${leftOut}.`,
            },
          ]
        : []),
      ...limitations,
      ...manifests.limitations,
      ...config.limitations,
      ...tests.limitations,
      ...[...invalid].sort(compare).map((path) => ({
        code: 'INVALID_UTF8',
        message: 'The file is not valid UTF-8. Unreadable bytes were replaced.',
        path,
      })),
      ...typeLimitations(kept),
    ],
  };
}

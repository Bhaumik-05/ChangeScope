import { ChangeScopeError } from '@cs/contracts';
import type { SnapshotResult } from '../pipelines/stages.ts';
import { compare, fileName, fileTypeOf, folderOf, packageOf } from './paths.ts';
import { resolveCommit } from './resolve.ts';
import { readGit } from './run.ts';

/** The file types the parser reads. */
const parsableTypes = new Set(['js', 'jsx', 'ts', 'tsx', 'html', 'css']);

interface TreeEntry {
  path: string;
  /** `blob`, or `commit` for a submodule. */
  type: string;
  objectId: string;
}

/** Every entry of the commit's tree, so only tracked files, sorted by path. */
async function readTree(repositoryPath: string, commitSha: string): Promise<TreeEntry[]> {
  const output = await readGit(repositoryPath, ['ls-tree', '-r', '-z', '--full-tree', commitSha]);
  return (
    output
      .toString('utf8')
      .split('\0')
      .filter((record) => record !== '')
      // `<mode> <type> <object ID>\t<path>`
      .map((record) => {
        const tab = record.indexOf('\t');
        const [, type = '', objectId = ''] = record.slice(0, tab).split(' ');
        return { path: record.slice(tab + 1), type, objectId };
      })
      .sort((a, b) => compare(a.path, b.path))
  );
}

/**
 * The stored bytes of blobs, decoded as UTF-8 and otherwise unchanged: no filter runs, and the
 * byte order mark and line endings stay. One Git process reads them all.
 */
async function readTexts(repositoryPath: string, objectIds: string[]): Promise<string[]> {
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
    return output.toString('utf8', content, content + Number(size));
  });
}

/** The files of one commit, read from Git without a checkout (FR-06, FR-07). */
export async function readSnapshot(
  repositoryPath: string,
  commitSha: string,
): Promise<SnapshotResult> {
  const sha = resolveCommit(repositoryPath, commitSha);
  const entries = await readTree(repositoryPath, sha);

  const packageFolders = new Set(
    entries
      .filter((entry) => entry.type === 'blob' && fileName(entry.path) === 'package.json')
      .map((entry) => folderOf(entry.path)),
  );
  const files = entries.map((entry) => ({
    path: entry.path,
    package: packageOf(entry.path, packageFolders),
    fileType: fileTypeOf(entry.path),
    role: 'unclassified',
    roleEvidence: [],
    contentHash: entry.objectId,
  }));

  const sources = entries.filter(
    (entry) => entry.type === 'blob' && parsableTypes.has(fileTypeOf(entry.path)),
  );
  const texts = await readTexts(
    repositoryPath,
    sources.map((entry) => entry.objectId),
  );

  return {
    commitSha: sha,
    files,
    parsable: sources.map((entry, index) => ({
      path: entry.path,
      package: packageOf(entry.path, packageFolders),
      layer: 'unclassified',
      fileType: fileTypeOf(entry.path),
      text: texts[index] ?? '',
    })),
    packages: [...packageFolders]
      .sort(compare)
      .map((folder) => ({ folder, layer: 'unclassified' })),
    configFiles: [],
    limitations: [],
  };
}

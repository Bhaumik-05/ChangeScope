import { mkdirSync, mkdtempSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ChangeScopeError, type Limitation } from '@cs/contracts';
import { compare, fileName, fileTypeOf, isConfigName } from './paths.ts';
import { resolveCommit } from './resolve.ts';
import { readGit, runGit } from './run.ts';

export interface Hunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
}

export interface ChangedFile {
  /** The path in head, or in base for a deletion. */
  path: string;
  /** Only for a rename. */
  oldPath?: string;
  status: 'added' | 'modified' | 'deleted' | 'renamed';
  fileType: string;
  binary: boolean;
  linesAdded: number;
  linesDeleted: number;
  hunks: Hunk[];
}

export interface DiffResult {
  files: ChangedFile[];
  limitations: Limitation[];
}

const failed = () => new ChangeScopeError('GIT_FAILED', 'Git could not compare the two revisions.');

const statuses: Record<string, ChangedFile['status']> = {
  A: 'added',
  M: 'modified',
  T: 'modified',
  D: 'deleted',
  R: 'renamed',
};

/** The entries of `diff-tree --raw -z`: `:<modes> <IDs> <status>`, then one path or, renamed, two. */
function parseRaw(raw: Buffer) {
  const fields = raw.toString('utf8').split('\0');
  const entries = [];
  for (let at = 0; at < fields.length && fields[at] !== ''; ) {
    const [oldMode = '', newMode = '', , , letters = ''] = (fields[at++] ?? '').slice(1).split(' ');
    const letter = letters.charAt(0);
    const status = statuses[letter];
    if (status === undefined) throw failed();
    const oldPath = status === 'renamed' ? fields[at++] : undefined;
    const path = fields[at++] ?? '';
    // A symlink (120000) or a submodule (160000) holds a target, not lines of the project.
    const link = [oldMode, newMode].some((mode) => mode === '120000' || mode === '160000');
    // A change of type is written as a deletion and a creation.
    entries.push({ path, oldPath, status, link, sections: letter === 'T' ? 2 : 1 });
  }
  return entries;
}

/** As much of a line as a header needs. The rest is file content, of any length. */
const headerLength = 100;

/**
 * The sections of `diff-tree -p -U0`, one per `diff --git` line, read piece by piece because a patch
 * can be longer than any string. Every line of file content starts with `+`, `-` or `\`, so content
 * cannot look like a header.
 */
export function patchReader() {
  const sections: { binary: boolean; hunks: Hunk[] }[] = [];
  /** The start of the line that is being read. */
  let line = '';

  const readLine = () => {
    if (line.startsWith('diff --git ')) sections.push({ binary: false, hunks: [] });
    const section = sections.at(-1);
    if (section === undefined) return;
    if (line.startsWith('Binary files ')) section.binary = true;
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk === null) return;
    // A count of one is left out.
    const [, oldStart, oldCount = '1', newStart, newCount = '1'] = hunk;
    section.hunks.push({
      oldStart: Number(oldStart),
      oldCount: Number(oldCount),
      newStart: Number(newStart),
      newCount: Number(newCount),
    });
  };

  return {
    sections,
    /** Reads the next piece. Git ends the last line with a line feed, as it does every line. */
    push(piece: Buffer): void {
      for (let from = 0; from < piece.length; ) {
        const feed = piece.indexOf(10, from);
        const to = feed === -1 ? piece.length : feed;
        if (line.length < headerLength) {
          line += piece.toString('latin1', from, Math.min(to, from + headerLength - line.length));
        }
        if (feed === -1) return;
        readLine();
        line = '';
        from = feed + 1;
      }
    },
  };
}

/**
 * Joins the two answers of Git by position. A different number of sections would give hunks to the
 * wrong file, so it stops the run.
 */
export function parseDiff(
  raw: Buffer,
  { sections }: ReturnType<typeof patchReader>,
): ChangedFile[] {
  const entries = parseRaw(raw);
  if (sections.length !== entries.reduce((sum, entry) => sum + entry.sections, 0)) throw failed();

  let next = 0;
  return entries.map(({ path, oldPath, status, link, sections: count }) => {
    const section = sections[next];
    next += count;
    const binary = !link && section?.binary === true;
    const hunks = link ? [] : (section?.hunks ?? []);
    return {
      path,
      ...(oldPath !== undefined && { oldPath }),
      status,
      fileType: fileTypeOf(path),
      binary,
      // With no context lines, a hunk holds only the lines that were deleted and added.
      linesAdded: hunks.reduce((sum, hunk) => sum + hunk.newCount, 0),
      linesDeleted: hunks.reduce((sum, hunk) => sum + hunk.oldCount, 0),
      hunks,
    };
  });
}

/** `rmSync` can delete nothing on Windows, under a path with `é`, and report no error. */
export function removeFolder(folder: string): void {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) removeFolder(path);
    else unlinkSync(path);
  }
  rmdirSync(folder);
}

/**
 * Runs `diff-tree` in an empty repository that borrows the objects of the real one, so no
 * configuration and no attributes, of the repository or of this machine, change the result.
 */
async function diffTrees(repositoryPath: string, baseSha: string, headSha: string) {
  const ask = (args: string[]) => {
    const run = runGit(repositoryPath, ['rev-parse', ...args]);
    if (run.status !== 0) throw failed();
    return run.stdout.replace(/\r?\n$/, '');
  };
  const format = ask(['--show-object-format']);
  const objects = ask(['--path-format=absolute', '--git-path', 'objects']);

  const work = mkdtempSync(join(tmpdir(), 'cs-diff-'));
  try {
    const empty = join(work, 'empty');
    writeFileSync(empty, '');
    const env = { GIT_CONFIG_GLOBAL: empty, GIT_CONFIG_NOSYSTEM: '1', GIT_ATTR_NOSYSTEM: '1' };
    const borrower = join(work, 'borrow.git');
    mkdirSync(borrower);
    // With no template, nothing of the machine's is copied into the new repository.
    await readGit(
      borrower,
      ['init', '--bare', '--quiet', '--template=', `--object-format=${format}`],
      '',
      env,
    );
    mkdirSync(join(borrower, 'objects', 'info'), { recursive: true });
    writeFileSync(join(borrower, 'objects', 'info', 'alternates'), `${objects}\n`);

    const diffTree = (output: string[], receive?: (piece: Buffer) => void) =>
      readGit(
        borrower,
        [
          '-c',
          `core.attributesFile=${empty}`,
          'diff-tree',
          '-r',
          '-M50%',
          '--no-ext-diff',
          '--no-textconv',
          '--no-color',
          ...output,
          baseSha,
          headSha,
        ],
        '',
        env,
        receive,
      );
    const raw = await diffTree(['--raw', '-z']);
    const patch = patchReader();
    await diffTree(['-p', '-U0'], patch.push);
    return parseDiff(raw, patch);
  } finally {
    removeFolder(work);
  }
}

/** A manifest or compiler setting of the project, not of an installed dependency. */
const isProjectConfig = (path: string) =>
  isConfigName(fileName(path)) && !path.split('/').includes('node_modules');

/** The files and lines that changed between two commits (FR-07). */
export async function readDiff(
  repositoryPath: string,
  effectiveBaseSha: string,
  headSha: string,
): Promise<DiffResult> {
  const base = resolveCommit(repositoryPath, effectiveBaseSha);
  const head = resolveCommit(repositoryPath, headSha);
  const files = (await diffTrees(repositoryPath, base, head)).sort((a, b) =>
    compare(a.path, b.path),
  );
  const limitations = files
    .filter((file) => [file.path, file.oldPath ?? file.path].some(isProjectConfig))
    .map((file) => ({
      code: 'CONFIG_CHANGED',
      message: 'A manifest or compiler setting changed. Its effect on the code is not analyzed.',
      path: file.path,
    }));
  return { files, limitations };
}

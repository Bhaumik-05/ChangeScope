import type { Range } from '@cs/contracts';
import { type ParseFile, parseSources } from '../../src/index.ts';
import { resolveScripts } from '../../src/resolve/resolve-scripts.ts';

export const commitSha = 'a'.repeat(40);

export function file(path: string, text: string): ParseFile {
  return { path, package: '.', layer: 'unclassified', fileType: path.split('.').pop() ?? '', text };
}

export const sourceFile = (path: string) => ({
  path,
  package: '.',
  fileType: path.split('.').pop() ?? '',
  role: 'source',
  roleEvidence: [],
  contentHash: path,
});

/** `line:text` of a range, so an expected range is written by hand as the code it covers. */
export function covered(
  text: string,
  { startLine, startColumn, endLine, endColumn }: Range,
): string {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const picked = lines.slice(startLine - 1, endLine);
  const last = picked.length - 1;
  picked[last] = picked[last]?.slice(0, endColumn - 1) ?? '';
  picked[0] = picked[0]?.slice(startColumn - 1) ?? '';
  return `${startLine}:${picked.join('\n')}`;
}

/** Parses and resolves, and writes each dependency as `type source -> target rule @ line:text`. */
export async function resolve(
  files: ParseFile[],
  folders: string[] = ['.'],
  /** Configuration files by path, and the other files of the tree that are not scripts. */
  {
    configs = {},
    others = [],
    skipped = [],
    tests = [],
  }: {
    configs?: Record<string, string>;
    others?: string[];
    skipped?: string[];
    /** The files that have the role `test`. */
    tests?: string[];
  } = {},
) {
  const packages = folders.map((folder) => ({ folder, layer: 'unclassified' as const }));
  const parsed = await parseSources({ commitSha, packages, files });
  const output = resolveScripts({
    commitSha,
    files: [
      ...[...files.map((f) => f.path), ...Object.keys(configs), ...others].map((path) => ({
        ...sourceFile(path),
        role: tests.includes(path) ? 'test' : 'source',
      })),
      ...skipped.map((path) => ({ ...sourceFile(path), skipReason: 'too-large' })),
    ],
    parsable: files,
    packages,
    configs: Object.entries(configs).map(([path, text]) => ({ path, text })),
    parsed,
  });
  const entities = new Map(parsed.entities.map((e) => [e.id, e]));
  // A key of the root package is written without it.
  const key = (id: string) => entities.get(id)?.key.replace(/^\.\|/, '');
  const rows = output.dependencies.map((d) => {
    const path = entities.get(d.sourceId)?.path;
    const text = files.find((f) => f.path === path)?.text ?? '';
    const evidence = d.evidence.map((range) => covered(text, range)).join(',');
    return `${d.type} ${key(d.sourceId)} -> ${key(d.targetId)} ${d.rule} @ ${evidence}`;
  });
  const links = rows.filter((r) => !r.startsWith('IMPORTS')).sort();
  const unresolved = output.unresolvedReferences.map((u) => {
    const path = entities.get(u.sourceId)?.path;
    const text = files.find((f) => f.path === path)?.text ?? '';
    const at = `${key(u.sourceId)} @ ${covered(text, u.range)}`;
    return [u.reason, at, ...u.candidateTargetIds.map(key)].join(' | ');
  });
  return { rows: [...rows].sort(), links, unresolved: unresolved.sort(), output, entities };
}

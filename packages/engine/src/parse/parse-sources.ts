import { ChangeScopeError, type Entity, type Limitation } from '@cs/contracts';
import { createEntity } from './entity.ts';
import { errorNodes } from './errors.ts';
import { loadParsers, type Parsers } from './grammars.ts';
import { contentHash } from './hash.ts';
import { lineIndex } from './positions.ts';
import { scriptEntities } from './script-entities.ts';
import type { Grammar, PackageFolder, ParsedSources, ParseFile, ParseInput } from './types.ts';

const grammarOfType = new Map<string, Grammar>([
  ['js', 'javascript'],
  ['jsx', 'javascript'],
  ['ts', 'typescript'],
  ['tsx', 'tsx'],
  ['html', 'html'],
  ['css', 'css'],
]);

/** Sorts by code unit, so the order does not depend on the machine's locale. */
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const lastPart = (path: string) => path.slice(path.lastIndexOf('/') + 1);

function packageEntity(commitSha: string, { folder, layer }: PackageFolder): Entity {
  return createEntity(commitSha, {
    kind: 'package',
    name: lastPart(folder),
    qualifiedName: folder,
    layer,
    package: folder,
    path: folder,
    range: { startLine: 1, startColumn: 1, endLine: 1, endColumn: 1 },
    exported: false,
    contentHash: contentHash(),
  });
}

function parseFile(
  commitSha: string,
  file: ParseFile,
  grammar: Grammar,
  parsers: Parsers,
): { entities: Entity[]; limitations: Limitation[] } {
  // The mark is not part of the text: columns and hashes are the same without it.
  const text = file.text.replace(/^\uFEFF/, '');
  const tree = parsers.get(grammar)?.parse(text);
  if (!tree) throw new ChangeScopeError('PARSE_FAILED', `${file.path} could not be parsed.`);

  try {
    const rangeAt = lineIndex(text);
    const name = lastPart(file.path);
    const script =
      grammar === 'html' || grammar === 'css'
        ? { entities: [], declared: new Set<number>() }
        : scriptEntities(commitSha, file, tree.rootNode, text, rangeAt);
    const entity = createEntity(commitSha, {
      kind: grammar === 'html' ? 'document' : 'file',
      name,
      qualifiedName: name,
      layer: file.layer,
      package: file.package,
      path: file.path,
      range: rangeAt(0, text.length),
      exported: false,
      contentHash: contentHash([tree.rootNode], text, script.declared),
    });
    const limitations = errorNodes(tree.rootNode).map((node) => ({
      code: 'PARSE_ERROR',
      message: 'The file has a syntax error here.',
      path: file.path,
      range: rangeAt(node.startIndex, node.endIndex),
    }));
    return { entities: [entity, ...script.entities], limitations };
  } finally {
    tree.delete();
  }
}

/**
 * Parses the files of one revision into entities (FR-09, FR-10). Nothing is read from disk but the
 * grammars, and nothing in the files is run. A file of another type is left out.
 */
export async function parseSources(input: ParseInput): Promise<ParsedSources> {
  const parsers = await loadParsers();
  const result: ParsedSources = {
    entities: input.packages.map((folder) => packageEntity(input.commitSha, folder)),
    limitations: [],
    files: [],
  };

  for (const file of [...input.files].sort((a, b) => compare(a.path, b.path))) {
    const grammar = grammarOfType.get(file.fileType);
    if (grammar === undefined) continue;
    const parsed = parseFile(input.commitSha, file, grammar, parsers);
    result.files.push({ path: file.path, grammar });
    result.entities.push(...parsed.entities);
    result.limitations.push(...parsed.limitations);
  }

  result.entities.sort((a, b) => compare(a.id, b.id));
  return result;
}

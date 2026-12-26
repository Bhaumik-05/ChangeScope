import { ChangeScopeError, type Entity, type Limitation } from '@cs/contracts';
import { cssEntities } from './css.ts';
import { createEntity } from './entity.ts';
import { errorNodes } from './errors.ts';
import { loadParsers, type Parsers } from './grammars.ts';
import { contentHash } from './hash.ts';
import { htmlDocument } from './html.ts';
import { lineIndex } from './positions.ts';
import { blankComments, hiddenFromParser, parseRepaired } from './repair.ts';
import { scriptEntities } from './script-entities.ts';
import type {
  ExportRecord,
  Grammar,
  ImportRecord,
  NameRecord,
  PackageFolder,
  ParsedFile,
  ParsedSources,
  ParseFile,
  ParseInput,
} from './types.ts';

/** What a file holds besides the file or document itself. */
interface Extracted {
  entities: Entity[];
  /** The nodes that are not part of the file's own tokens. */
  declared: Set<number>;
  imports?: ImportRecord[];
  exports?: ExportRecord[];
  names?: NameRecord[];
}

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
): { entities: Entity[]; limitations: Limitation[] } & Omit<ParsedFile, 'path' | 'grammar'> {
  // The mark is not part of the text: columns and hashes are the same without it.
  const written = file.text.replace(/^\uFEFF/, '');
  const text = grammar === 'css' ? blankComments(written) : written;
  const parser = parsers.get(grammar);
  const copy = grammar === 'css' ? hiddenFromParser(text) : text;
  const tree = parser && parseRepaired(parser, copy, grammar);
  if (!tree) throw new ChangeScopeError('PARSE_FAILED', `${file.path} could not be parsed.`);

  try {
    const rangeAt = lineIndex(text);
    const name = lastPart(file.path);
    const entity = (kind: 'file' | 'document', hash: string) =>
      createEntity(commitSha, {
        kind,
        name,
        qualifiedName: name,
        layer: file.layer,
        package: file.package,
        path: file.path,
        range: rangeAt(0, text.length),
        exported: false,
        contentHash: hash,
      });
    const errors = errorNodes(tree.rootNode).map((node) => ({
      code: 'PARSE_ERROR',
      message: 'The file has a syntax error here.',
      path: file.path,
      range: rangeAt(node.startIndex, node.endIndex),
    }));

    if (grammar === 'html') {
      const html = htmlDocument(file, tree.rootNode, text, rangeAt);
      return {
        entities: [entity('document', html.contentHash)],
        limitations: [...errors, ...html.limitations],
        imports: [],
        exports: [],
        names: [],
        references: html.references,
      };
    }
    const extract = grammar === 'css' ? cssEntities : scriptEntities;
    const {
      entities,
      declared,
      imports = [],
      exports = [],
      names = [],
    }: Extracted = extract(commitSha, file, tree.rootNode, text, rangeAt);
    return {
      entities: [entity('file', contentHash([tree.rootNode], text, declared)), ...entities],
      limitations: errors,
      imports,
      exports,
      names,
      references: [],
    };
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
    let parsed: ReturnType<typeof parseFile>;
    try {
      parsed = parseFile(input.commitSha, file, grammar, parsers);
    } catch (error) {
      // What a deeply nested file overflows. The other files are still analyzed (SRS §3.7).
      if (!(error instanceof RangeError)) throw error;
      result.limitations.push({
        code: 'PARSE_ERROR',
        message: 'The file is nested too deeply to be analyzed.',
        path: file.path,
      });
      continue;
    }
    const { imports, exports, names, references } = parsed;
    result.files.push({ path: file.path, grammar, imports, exports, names, references });
    for (const entity of parsed.entities) result.entities.push(entity);
    for (const limitation of parsed.limitations) result.limitations.push(limitation);
  }

  result.entities.sort((a, b) => compare(a.id, b.id));
  return result;
}

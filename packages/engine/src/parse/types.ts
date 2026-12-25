import type { Entity, Layer, Limitation, Range } from '@cs/contracts';

export type Grammar = 'javascript' | 'typescript' | 'tsx' | 'html' | 'css';

export interface PackageFolder {
  /** The folder holding a `package.json`, relative to the root, or `.` for the root. */
  folder: string;
  layer: Layer;
}

export interface ParseFile {
  path: string;
  package: string;
  layer: Layer;
  /** The extension without the dot. */
  fileType: string;
  text: string;
}

/** The source files of one revision. */
export interface ParseInput {
  commitSha: string;
  packages: readonly PackageFolder[];
  files: readonly ParseFile[];
}

/** What is read from a module, and what holds it here. */
export interface BoundName {
  /** The name asked of the module; `*` is the module itself. */
  imported: string;
  /** The names then read from it in turn, as `ObjectId` in `require('m').Types.ObjectId`. */
  members?: string[];
  /** Missing when no binding holds what is read. */
  local?: string;
}

/** One `import`, `export … from`, `import()`, `require` or `@import`. */
export interface ImportRecord {
  /** Missing when it is not written as a string. */
  specifier?: string;
  names: BoundName[];
  /** Set for `export … from`, where `local` is the name under which it is exported again. */
  reexport?: boolean;
  range: Range;
}

/** One exported name. `=` is the module itself, as with `module.exports =`. */
export interface ExportRecord {
  /** Missing when what is exported has no name in the file, as in `exports.total = compute()`. */
  local?: string;
  exported: string;
  range: Range;
}

/** Where the name of an entity is written, for joining it to the TypeScript checker (M03). */
export interface NameRecord {
  entityId: string;
  range: Range;
}

/** What an HTML file loads, and the ids and class names written in it. */
export interface HtmlReference {
  type: 'script' | 'stylesheet' | 'id' | 'class';
  /** Missing when a `src` or `href` is filled in by a template. */
  value?: string;
  range: Range;
}

/** What the resolvers start from in one file. */
export interface Records {
  imports: ImportRecord[];
  exports: ExportRecord[];
  names: NameRecord[];
}

export interface ParsedFile extends Records {
  path: string;
  grammar: Grammar;
  references: HtmlReference[];
}

export interface ParsedSources {
  entities: Entity[];
  limitations: Limitation[];
  files: ParsedFile[];
}

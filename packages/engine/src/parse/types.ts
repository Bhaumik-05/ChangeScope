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

/** One `import`, `require` or `@import`. */
export interface ImportRecord {
  /** Missing when it is not written as a string. */
  specifier?: string;
  range: Range;
}

/** What an HTML file loads, and the ids and class names written in it. */
export interface HtmlReference {
  type: 'script' | 'stylesheet' | 'id' | 'class';
  value: string;
  range: Range;
}

export interface ParsedFile {
  path: string;
  grammar: Grammar;
  imports: ImportRecord[];
  references: HtmlReference[];
}

export interface ParsedSources {
  entities: Entity[];
  limitations: Limitation[];
  files: ParsedFile[];
}

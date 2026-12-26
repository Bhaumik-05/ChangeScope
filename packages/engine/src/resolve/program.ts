import { posix } from 'node:path';
import ts from 'typescript';

/** The supplied files are placed under this folder, which exists only in memory. */
const root = '/repo/';

/**
 * The parsed library files of the compiler. They are the same for every program and large, so each
 * is read and parsed once: the DOM library alone takes longer than a small repository.
 */
const libraries = new Map<string, ts.SourceFile>();

export interface Sources {
  checker: ts.TypeChecker;
  sourceFile(path: string): ts.SourceFile | undefined;
  /** The repository path of a source file; nothing for a library file of the compiler. */
  pathOf(file: ts.SourceFile): string | undefined;
}

/**
 * A compiler program over the given texts. It reads nothing from disk but its own library files.
 * `resolve` gives the file that a specifier names, or nothing.
 */
export function createSources(
  texts: ReadonlyMap<string, string>,
  resolve: (from: string, specifier: string) => string | undefined,
): Sources {
  const options: ts.CompilerOptions = {
    allowJs: true,
    checkJs: false,
    noEmit: true,
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    // Without this, files with no import or export share one scope and are linked by name.
    moduleDetection: ts.ModuleDetectionKind.Force,
    jsx: ts.JsxEmit.Preserve,
    lib: ['lib.es2023.d.ts', 'lib.dom.d.ts'],
    types: [],
  };
  const libraryFile = ts.getDefaultLibFilePath(options).replaceAll('\\', '/');
  const libraryFolder = `${posix.dirname(libraryFile)}/`;
  const isLibrary = (name: string) =>
    name.startsWith(libraryFolder) && posix.basename(name).startsWith('lib.');
  const textOf = (name: string) =>
    name.startsWith(root) ? texts.get(name.slice(root.length)) : undefined;
  const read = (name: string) => (isLibrary(name) ? ts.sys.readFile(name) : textOf(name));

  const host: ts.CompilerHost = {
    getSourceFile: (name, version) => {
      const held = libraries.get(name);
      if (held) return held;
      const text = read(name);
      if (text === undefined) return undefined;
      const file = ts.createSourceFile(name, text, version, true);
      if (isLibrary(name)) libraries.set(name, file);
      return file;
    },
    getDefaultLibFileName: () => libraryFile,
    writeFile: () => {},
    getCurrentDirectory: () => root,
    getCanonicalFileName: (name) => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
    fileExists: (name) => textOf(name) !== undefined,
    readFile: read,
    resolveModuleNameLiterals: (literals, from) =>
      literals.map((literal) => {
        const found = resolve(from.slice(root.length), literal.text);
        if (found === undefined) return { resolvedModule: undefined };
        const extension = posix.extname(found) as ts.Extension;
        return { resolvedModule: { resolvedFileName: root + found, extension } };
      }),
  };
  const program = ts.createProgram(
    [...texts.keys()].map((path) => root + path),
    options,
    host,
  );

  return {
    checker: program.getTypeChecker(),
    sourceFile: (path) => program.getSourceFile(root + path),
    pathOf: (file) =>
      file.fileName.startsWith(root) ? file.fileName.slice(root.length) : undefined,
  };
}

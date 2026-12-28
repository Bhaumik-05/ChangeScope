import { posix } from 'node:path';
import ts from 'typescript';
import { unwrap } from './syntax.ts';

/** The supplied files are placed under this folder, which exists only in memory. */
const root = '/repo/';

/**
 * The parsed library files of the compiler. They are the same for every program and large, so each
 * is read and parsed once: the DOM library alone takes longer than a small repository.
 */
const libraries = new Map<string, ts.SourceFile>();

export interface Sources {
  checker: ts.TypeChecker;
  /** Every script file, sorted. */
  paths: string[];
  sourceFile(path: string): ts.SourceFile | undefined;
  /** The repository path of a source file; nothing for a library file of the compiler. */
  pathOf(file: ts.SourceFile): string | undefined;
}

/** Deeper than any code that is written by hand; the compiler overflows at a few thousand. */
const maxDepth = 500;

/** The same for `const b = a; const c = b;`, where it overflows between 500 and 700. */
const maxAliases = 400;

const logical = new Set([
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.QuestionQuestionToken,
]);

/**
 * Whether variables of a file are set from one another in too long a chain. A name that is declared
 * twice is left out: which one is meant is not known here.
 */
function aliasedTooDeeply(declared: readonly ts.VariableDeclaration[]): boolean {
  if (declared.length <= maxAliases) return false;
  const from = new Map<string, string | undefined>();
  for (const { name, initializer } of declared) {
    if (!ts.isIdentifier(name)) continue;
    let root = initializer && unwrap(initializer);
    while (root && ts.isPropertyAccessExpression(root)) root = unwrap(root.expression);
    const source = root && ts.isIdentifier(root) ? root.text : undefined;
    from.set(name.text, from.has(name.text) ? undefined : source);
  }
  const lengths = new Map<string, number>();
  for (const start of from.keys()) {
    const chain: string[] = [];
    let name: string | undefined = start;
    while (name !== undefined && !lengths.has(name)) {
      // Noted at once, so that a circle ends.
      lengths.set(name, 0);
      chain.push(name);
      name = from.get(name);
    }
    let length = name === undefined ? 0 : (lengths.get(name) ?? 0);
    for (const each of chain.reverse()) {
      if (from.get(each) !== undefined) length += 1;
      lengths.set(each, length);
    }
    if (length > maxAliases) return true;
  }
  return false;
}

/**
 * Whether a file is nested too deeply for the compiler, which walks a tree by recursion and would
 * fail for the whole program. A long chain of variables is followed by recursion too.
 */
export function nestedTooDeeply(path: string, text: string): boolean {
  let file: ts.SourceFile;
  try {
    file = ts.createSourceFile(path, text, ts.ScriptTarget.ESNext);
  } catch (error) {
    if (error instanceof RangeError) return true;
    throw error;
  }
  const declared: ts.VariableDeclaration[] = [];
  const pending: [ts.Node, number][] = [[file, 0]];
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const [node, depth] = next;
    if (depth > maxDepth) return true;
    if (ts.isVariableDeclaration(node)) declared.push(node);
    // The compiler takes a chain such as `a + b + c` without recursion, but not `a || b || c`.
    const chained =
      ts.isBinaryExpression(node) && !logical.has(node.operatorToken.kind) ? node.left : undefined;
    ts.forEachChild(node, (child) => {
      pending.push([child, child === chained ? depth : depth + 1]);
    });
  }
  return aliasedTooDeeply(declared);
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
    paths: [...texts.keys()].sort(),
    sourceFile: (path) => program.getSourceFile(root + path),
    pathOf: (file) =>
      file.fileName.startsWith(root) ? file.fileName.slice(root.length) : undefined,
  };
}

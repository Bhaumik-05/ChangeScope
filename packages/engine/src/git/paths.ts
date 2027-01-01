// What F02 reads from a path. Paths are slash-separated, relative to the root, as Git stores them.

/** Plain code-unit order, so the order does not depend on the machine's locale. */
export const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The NUL-separated fields of a `-z` answer, still as bytes: a path that is not UTF-8 must be seen
 * before it is decoded, because decoding can give two paths one name.
 */
export function nulFields(output: Buffer): Buffer[] {
  const fields: Buffer[] = [];
  for (let from = 0; from < output.length; ) {
    const end = output.indexOf(0, from);
    const to = end === -1 ? output.length : end;
    fields.push(output.subarray(from, to));
    from = to + 1;
  }
  return fields;
}

/** The last segment of a path. */
export const fileName = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/** The folder of a path, with `.` for the root. */
export function folderOf(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash === -1 ? '.' : path.slice(0, slash);
}

/** The extension in lower case without the dot, or `none`. A leading dot is not an extension. */
export function fileTypeOf(path: string): string {
  const name = fileName(path);
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return 'none';
  return name.slice(dot + 1).toLowerCase();
}

/** The file types the parser reads. */
export const parsableTypes: ReadonlySet<string> = new Set([
  'js',
  'jsx',
  'ts',
  'tsx',
  'html',
  'css',
]);

/** File types that hold code or styles which the parser does not read yet. */
export const unsupportedTypes = [
  'mjs',
  'cjs',
  'mts',
  'cts',
  'vue',
  'svelte',
  'scss',
  'sass',
  'less',
];

/** `package.json`, `tsconfig*.json` or `jsconfig*.json`, matched as written. */
export const isConfigName = (name: string) =>
  name === 'package.json' || /^[tj]sconfig.*\.json$/.test(name);

/** What a test configuration is named after, in the order of the spec of F09. */
export type TestConfigKind = 'jest' | 'vitest' | 'vite' | 'workspace';

/** The kind of the test configuration that has this name, if it is one. */
export function testConfigKind(name: string): TestConfigKind | undefined {
  if (/^vitest\.workspace\.(?:[cm]?[jt]s|json)$/.test(name)) return 'workspace';
  const [, tool, extension] =
    /^(jest|vitest|vite)\.config(?:\.[^.]+)?\.([cm]?[jt]s|json)$/.exec(name) ?? [];
  return extension === 'json' && tool !== 'jest' ? undefined : (tool as TestConfigKind | undefined);
}

/** The nearest folder above the file that is a package, or `.` when there is none. */
export function packageOf(path: string, folders: ReadonlySet<string>): string {
  let folder = folderOf(path);
  while (folder !== '.' && !folders.has(folder)) folder = folderOf(folder);
  return folder;
}

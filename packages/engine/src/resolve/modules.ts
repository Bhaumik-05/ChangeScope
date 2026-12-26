import { posix } from 'node:path';

const extensions = ['.ts', '.tsx', '.js', '.jsx'];

/**
 * The script file that a relative specifier names: the path as written, then with each extension,
 * then the `index` of the folder. A written `.js` or `.jsx` also matches the TypeScript file.
 */
export function relativeModule(
  from: string,
  specifier: string,
  scripts: ReadonlySet<string>,
): string | undefined {
  if (!/^\.\.?(\/|$)/.test(specifier)) return undefined;
  const written = posix.join(posix.dirname(from), specifier).replace(/\/$/, '');
  const stem = written.replace(/\.jsx?$/, '');
  const candidates = [
    written,
    ...extensions.map((extension) => written + extension),
    ...extensions.map((extension) => posix.join(written, `index${extension}`)),
    ...(stem === written ? [] : [`${stem}.ts`, `${stem}.tsx`]),
  ];
  return candidates.find((candidate) => scripts.has(candidate));
}

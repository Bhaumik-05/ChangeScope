import type { SourceFile } from '@cs/contracts';
import type { PackageFolder, ParsedSources, ParseFile } from '../parse/types.ts';

/** A `package.json`, `tsconfig*.json` or `jsconfig*.json`, or a file that one of them reaches. */
export interface ConfigFile {
  path: string;
  text: string;
}

/**
 * What the JavaScript and TypeScript links of one revision are found from. It differs from the
 * `ResolverInput` of `pipelines/stages.ts`; the adapter is in `pipelines/index-repository.ts`.
 */
export interface ScriptInput {
  commitSha: string;
  /** Every file of the tree, the skipped ones included. */
  files: readonly SourceFile[];
  parsable: readonly ParseFile[];
  packages: readonly PackageFolder[];
  configs: readonly ConfigFile[];
  parsed: ParsedSources;
}

import type { SourceFile } from '@cs/contracts';
import type { PackageFolder, ParsedSources, ParseFile } from '../parse/types.ts';

/** A `package.json`, `tsconfig*.json` or `jsconfig*.json`, or a file that one of them reaches. */
export interface ConfigFile {
  path: string;
  text: string;
}

/**
 * What the JavaScript and TypeScript links of one revision are found from. It differs from the
 * `ResolverInput` of `pipelines/stages.ts`; the adapter comes with the F05 revision (F04 plan).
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

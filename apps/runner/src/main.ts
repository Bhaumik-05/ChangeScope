import { resolve } from 'node:path';
import { ChangeScopeError } from '@cs/contracts';
import { analyzeRevisions, indexRepository } from '@cs/engine';

export type RunResult = { exitCode: number; stdout: string; stderr: string };

export type Steps = { indexRepository: typeof indexRepository };

const usage =
  'Usage: runner index <path> --ref <ref>, or runner analyze <path> --base <ref> --head <ref>';

/** The path, and the value of each of `names`. All are required, and each is given once. */
function parseArguments<Name extends string>(
  args: string[],
  names: readonly Name[],
): { path: string; refs: Record<Name, string> } {
  const invalid = new ChangeScopeError('INVALID_ARGUMENTS', usage);
  let path: string | undefined;
  const refs: Partial<Record<Name, string>> = {};
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] as string;
    const name = names.find((each) => arg === `--${each}`);
    if (name !== undefined) {
      i += 1;
      if (refs[name] !== undefined || i >= args.length) throw invalid;
      refs[name] = args[i];
    } else if (arg.startsWith('--') || path !== undefined) {
      throw invalid;
    } else {
      path = arg;
    }
  }
  if (!path || names.some((name) => refs[name] === undefined)) throw invalid;
  return { path, refs: refs as Record<Name, string> };
}

/** The whole command, as a function: arguments in, exit code and output out. */
export async function main(
  argv: string[],
  options: { cwd?: string; indexRepository?: Steps['indexRepository'] } = {},
): Promise<RunResult> {
  const folder = (path: string) => resolve(options.cwd ?? process.cwd(), path);
  const run = async ([command, ...rest]: string[]) => {
    if (command === 'index') {
      const { path, refs } = parseArguments(rest, ['ref']);
      return (options.indexRepository ?? indexRepository)(folder(path), refs.ref);
    }
    if (command === 'analyze') {
      const { path, refs } = parseArguments(rest, ['base', 'head']);
      return analyzeRevisions(folder(path), refs.base, refs.head);
    }
    throw new ChangeScopeError('INVALID_ARGUMENTS', usage);
  };
  try {
    return { exitCode: 0, stdout: `${JSON.stringify(await run(argv), null, 2)}\n`, stderr: '' };
  } catch (error) {
    // Only a ChangeScopeError has a message that is safe to show. Anything else may hold a path.
    if (error instanceof ChangeScopeError) {
      const exitCode = error.code === 'INVALID_ARGUMENTS' ? 2 : 1;
      return { exitCode, stdout: '', stderr: `${error.code}: ${error.message}\n` };
    }
    return { exitCode: 1, stdout: '', stderr: 'INTERNAL_ERROR: The runner failed unexpectedly.\n' };
  }
}

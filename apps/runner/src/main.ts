import { resolve } from 'node:path';
import { ChangeScopeError } from '@cs/contracts';
import { indexRepository } from '@cs/engine';

export type RunResult = { exitCode: number; stdout: string; stderr: string };

export type Steps = { indexRepository: typeof indexRepository };

const usage = 'Usage: runner index <path> --ref <ref>';

function parseIndexArguments(args: string[]): { path: string; ref: string } {
  const invalid = new ChangeScopeError('INVALID_ARGUMENTS', usage);
  let path: string | undefined;
  let ref: string | undefined;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] as string;
    if (arg === '--ref') {
      i += 1;
      if (ref !== undefined || i >= args.length) throw invalid;
      ref = args[i];
    } else if (arg.startsWith('--') || path !== undefined) {
      throw invalid;
    } else {
      path = arg;
    }
  }
  if (path === undefined || path === '' || ref === undefined) throw invalid;
  return { path, ref };
}

/** The whole command, as a function: arguments in, exit code and output out. */
export async function main(
  argv: string[],
  options: { cwd?: string; indexRepository?: Steps['indexRepository'] } = {},
): Promise<RunResult> {
  try {
    const [command, ...rest] = argv;
    if (command !== 'index') throw new ChangeScopeError('INVALID_ARGUMENTS', usage);
    const { path, ref } = parseIndexArguments(rest);
    const run = options.indexRepository ?? indexRepository;
    const index = await run(resolve(options.cwd ?? process.cwd(), path), ref);
    return { exitCode: 0, stdout: `${JSON.stringify(index, null, 2)}\n`, stderr: '' };
  } catch (error) {
    // Only a ChangeScopeError has a message that is safe to show. Anything else may hold a path.
    if (error instanceof ChangeScopeError) {
      const exitCode = error.code === 'INVALID_ARGUMENTS' ? 2 : 1;
      return { exitCode, stdout: '', stderr: `${error.code}: ${error.message}\n` };
    }
    return { exitCode: 1, stdout: '', stderr: 'INTERNAL_ERROR: The runner failed unexpectedly.\n' };
  }
}

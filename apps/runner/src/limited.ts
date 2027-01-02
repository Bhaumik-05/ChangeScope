import { spawn } from 'node:child_process';

/**
 * The heap of the engine process, in MB. SRS §5.1 allows the whole process 6 GB, and Node needs
 * memory beside its heap: on a project of 10,000 files the process was up to 175 MB larger than
 * this limit.
 */
export const heapLimitMb = 5632;

export interface LimitedResult {
  exitCode: number;
  /** Bytes, because a report can be large and is only passed on. */
  stdout: Buffer;
  stderr: string;
}

/** What Node writes when it gives up for lack of memory; it then aborts. */
const outOfMemory = /^FATAL ERROR: .*out of memory/m;

const failure = (line: string): LimitedResult => ({
  exitCode: 1,
  stdout: Buffer.alloc(0),
  stderr: `${line}\n`,
});

/**
 * Runs a script in a Node process of its own with a heap limit. A process that runs out of memory
 * cannot report it itself, so this one does, without the text and the stack that Node prints.
 */
export function runLimited(
  script: string,
  args: readonly string[],
  { heapMb = heapLimitMb }: { heapMb?: number } = {},
): Promise<LimitedResult> {
  return new Promise((resolve) => {
    // `execArgv` holds the loader of TypeScript files. An argument wins over NODE_OPTIONS.
    const child = spawn(
      process.execPath,
      [...process.execArgv, `--max-old-space-size=${heapMb}`, script, ...args],
      { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
    );

    // Without this, the engine process would go on alone when the runner is stopped.
    const stops = (['SIGINT', 'SIGTERM'] as const).map((signal) => {
      const stop = () => {
        child.kill(signal);
        process.kill(process.pid, signal);
      };
      process.once(signal, stop);
      return () => process.off(signal, stop);
    });
    const finish = (result: LimitedResult) => {
      for (const remove of stops) remove();
      resolve(result);
    };

    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
    child.on('error', () => finish(failure('INTERNAL_ERROR: The runner failed unexpectedly.')));
    child.on('close', (code) => {
      const text = Buffer.concat(stderr).toString();
      // The exit codes of `main`. An abort gives a signal on Linux and another code on Windows.
      if (code === 0 || code === 1 || code === 2) {
        finish({ exitCode: code, stdout: Buffer.concat(stdout), stderr: text });
      } else if (outOfMemory.test(text)) {
        finish(
          failure(
            'MEMORY_LIMIT_REACHED: The analysis needs more memory than the limit of 6 GB allows.',
          ),
        );
      } else {
        finish(failure('INTERNAL_ERROR: The runner failed unexpectedly.'));
      }
    });
  });
}

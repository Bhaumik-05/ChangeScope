import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { heapLimitMb, runLimited } from '../src/limited.ts';

// The memory limit of SRS §5.1, and what is printed when the engine process dies (NFR-03, NFR-10).

let work: string;

/** A script that stands in for the engine process. */
function script(name: string, text: string): string {
  const path = join(work, `${name}.mjs`);
  writeFileSync(path, text);
  return path;
}

beforeAll(() => {
  work = realpathSync(mkdtempSync(join(tmpdir(), 'cs-limited-')));
});

afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(work, { recursive: true, force: true });
});

describe('the engine process', { timeout: 30_000 }, () => {
  it('ends with MEMORY_LIMIT_REACHED, and prints nothing else, when its heap is full', async () => {
    const grow = script(
      'grow',
      `import { writeSync } from 'node:fs';
       writeSync(1, 'half a report');
       const held = [];
       for (;;) held.push({ text: 'x'.repeat(10) + held.length });`,
    );

    const result = await runLimited(grow, [], { heapMb: 32 });

    expect(result).toEqual({
      exitCode: 1,
      stdout: Buffer.alloc(0),
      stderr:
        'MEMORY_LIMIT_REACHED: The analysis needs more memory than the limit of 6 GB allows.\n',
    });
  });

  it('ends with INTERNAL_ERROR when it crashes for another reason', async () => {
    // What it wrote about memory itself does not make it a memory problem.
    const crash = script(
      'crash',
      `import { writeSync } from 'node:fs';
       writeSync(2, 'note: JavaScript heap out of memory');
       process.abort();`,
    );

    const result = await runLimited(crash, []);

    expect(result.exitCode).toBe(1);
    expect(result.stdout.toString()).toBe('');
    expect(result.stderr).toBe('INTERNAL_ERROR: The runner failed unexpectedly.\n');
  });

  it('passes on the arguments, both outputs and the exit code', async () => {
    const echo = script(
      'echo',
      `process.stdout.write(JSON.stringify(process.argv.slice(2)) + ' é');
       process.stderr.write('SOME_CODE: text\\n');
       process.exitCode = 2;`,
    );

    const result = await runLimited(echo, ['a b', '--ref', '$(x) & "y"']);

    expect(result.stdout.toString()).toBe(`${JSON.stringify(['a b', '--ref', '$(x) & "y"'])} é`);
    expect(result.stderr).toBe('SOME_CODE: text\n');
    expect(result.exitCode).toBe(2);
  });

  it('has the limit of the runner, also when NODE_OPTIONS asks for another one', async () => {
    vi.stubEnv('NODE_OPTIONS', '--max-old-space-size=300');
    const limit = script(
      'limit',
      `import { getHeapStatistics } from 'node:v8';
       process.stdout.write(String(getHeapStatistics().heap_size_limit / 2 ** 20));`,
    );

    const megabytes = Number((await runLimited(limit, [])).stdout.toString());

    expect(heapLimitMb).toBe(5632);
    expect(megabytes).toBeGreaterThanOrEqual(5632);
    expect(megabytes).toBeLessThan(6144);
  });
});

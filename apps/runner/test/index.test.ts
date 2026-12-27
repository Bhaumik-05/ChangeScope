import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RepositoryIndexSchema } from '@cs/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { main } from '../src/main.ts';

// AC8, AC12, AC13 and AC16 for `runner index`, on a small repository made here.
// Every case except INTERNAL_ERROR goes through `pnpm --silent runner`.

const root = fileURLToPath(new URL('../../../', import.meta.url));
const pnpm = process.env.npm_execpath;
if (pnpm === undefined) throw new Error('Run the tests through pnpm, so npm_execpath is set.');

let work: string;
let emptyConfig: string;
let repo: string;
let sha: string;

const gitEnv = () => ({
  ...process.env,
  GIT_CONFIG_GLOBAL: emptyConfig,
  GIT_CONFIG_NOSYSTEM: '1',
});

function git(cwd: string, ...args: string[]): string {
  const run = spawnSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], {
    cwd,
    encoding: 'utf8',
    env: gitEnv(),
  });
  if (run.status !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr}`);
  return run.stdout.trim();
}

function runner(args: string[], env: NodeJS.ProcessEnv = process.env) {
  // npm_execpath is a script for some installs of pnpm and a native program for others.
  const native = !/\.[cm]?js$/.test(pnpm as string);
  const command = native ? (pnpm as string) : process.execPath;
  const prefix = native ? [] : [pnpm as string];
  const run = spawnSync(command, [...prefix, '--silent', 'runner', ...args], {
    cwd: root,
    encoding: 'utf8',
    env,
  });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
}

/** A failure prints one `CODE: message` line, with no stack trace, no absolute path and no output. */
function expectFailure(
  result: { status: number | null; stdout: string; stderr: string },
  exit: number,
  code: string,
) {
  expect(result.status, result.stderr).toBe(exit);
  expect(result.stdout).toBe('');
  expect(result.stderr).toMatch(new RegExp(`^${code}: .+\\n$`));
  expect(result.stderr).not.toMatch(/^\s+at /m);
  for (const path of [root, work, repo, tmpdir()]) {
    expect(result.stderr).not.toContain(path);
    expect(result.stderr).not.toContain(path.replaceAll('\\', '/'));
  }
}

beforeAll(() => {
  work = realpathSync(mkdtempSync(join(tmpdir(), 'cs-runner-')));
  emptyConfig = join(work, 'empty.gitconfig');
  writeFileSync(emptyConfig, '');
  repo = join(work, 'repo');
  mkdirSync(repo);
  git(repo, 'init', '--quiet');
  writeFileSync(join(repo, 'a.ts'), 'export const a = 1;\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '--quiet', '-m', 'one');
  sha = git(repo, 'rev-parse', 'HEAD');
});

afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

// Each run starts pnpm and loads the parsers and the compiler, which takes seconds.
const timeout = 30_000;

describe('runner index', { timeout }, () => {
  it('prints the index of the commit (F05 AC16)', () => {
    const result = runner(['index', repo, '--ref', 'HEAD']);

    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toBe('');
    const index = RepositoryIndexSchema.parse(JSON.parse(result.stdout));
    expect(index.commitSha).toBe(sha);
    expect(index.engineVersion).not.toBe('');
    expect(index.files.map((f) => f.path)).toEqual(['a.ts']);
    expect(index.entities.map((e) => e.key)).toEqual(['.|a.ts|file|a.ts', '.|a.ts|variable|a']);
    expect(index.dependencies).toEqual([]);
    expect(index.unresolvedReferences).toEqual([]);
    expect(index.externalCallCount).toBe(0);
    expect(index.diagnostics).toEqual([]);
  });

  it('resolves a branch name or a SHA the same way', () => {
    const byBranch = runner(['index', repo, '--ref', git(repo, 'branch', '--show-current')]);
    const bySha = runner(['index', repo, '--ref', sha]);

    expect(byBranch.status, byBranch.stderr).toBe(0);
    expect(bySha.stdout).toBe(byBranch.stdout);
  });

  it('ignores GIT_* variables inherited from the caller', () => {
    const other = join(work, 'other');
    mkdirSync(other);
    git(other, 'init', '--quiet');
    git(other, 'commit', '--quiet', '--allow-empty', '-m', 'other');

    const result = runner(['index', repo, '--ref', 'HEAD'], {
      ...process.env,
      GIT_DIR: join(other, '.git'),
      GIT_WORK_TREE: other,
    });

    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout).commitSha).toBe(sha);
  });

  it('gives byte-identical output from copies in different folders (AC13)', () => {
    const copyA = join(work, 'copy-a', 'deeper');
    const copyB = join(work, 'copy-b');
    cpSync(repo, copyA, { recursive: true });
    cpSync(repo, copyB, { recursive: true });

    const a = runner(['index', copyA, '--ref', 'HEAD']);
    const b = runner(['index', copyB, '--ref', 'HEAD']);

    expect(a.status, a.stderr).toBe(0);
    expect(a.stdout).toBe(b.stdout);
    expect(a.stdout).not.toContain(work.replaceAll('\\', '\\\\'));
    expect(a.stdout).not.toContain(work);
  });
});

describe('failures (AC12)', { timeout }, () => {
  it('NOT_A_REPOSITORY when the path does not exist', () => {
    expectFailure(runner(['index', join(work, 'missing'), '--ref', 'HEAD']), 1, 'NOT_A_REPOSITORY');
  });

  it('NOT_A_REPOSITORY when the folder is not a repository', () => {
    const plain = join(work, 'plain');
    mkdirSync(plain);

    expectFailure(runner(['index', plain, '--ref', 'HEAD']), 1, 'NOT_A_REPOSITORY');
  });

  it('INVALID_REVISION when the ref does not exist', () => {
    expectFailure(runner(['index', repo, '--ref', 'no-such-ref']), 1, 'INVALID_REVISION');
  });

  it('INVALID_REVISION when the repository has no commit', () => {
    const empty = join(work, 'empty-repo');
    mkdirSync(empty);
    git(empty, 'init', '--quiet');

    expectFailure(runner(['index', empty, '--ref', 'HEAD']), 1, 'INVALID_REVISION');
  });

  it.each(['-x', '--help', '--output=x'])('INVALID_REVISION when the ref is %s', (ref) => {
    expectFailure(runner(['index', repo, '--ref', ref]), 1, 'INVALID_REVISION');
  });

  it('INVALID_ARGUMENTS when the path is missing', () => {
    expectFailure(runner(['index']), 2, 'INVALID_ARGUMENTS');
  });

  it('INVALID_ARGUMENTS when --ref is missing', () => {
    expectFailure(runner(['index', repo]), 2, 'INVALID_ARGUMENTS');
  });

  it('INVALID_ARGUMENTS when --ref has no value', () => {
    expectFailure(runner(['index', repo, '--ref']), 2, 'INVALID_ARGUMENTS');
  });

  it('INVALID_ARGUMENTS when the command is unknown', () => {
    expectFailure(runner(['analyse', repo, '--ref', 'HEAD']), 2, 'INVALID_ARGUMENTS');
  });

  it('INVALID_ARGUMENTS when there is no command', () => {
    expectFailure(runner([]), 2, 'INVALID_ARGUMENTS');
  });

  it('INVALID_ARGUMENTS when an argument is extra or unknown', () => {
    expectFailure(runner(['index', repo, 'more', '--ref', 'HEAD']), 2, 'INVALID_ARGUMENTS');
    expectFailure(runner(['index', repo, '--ref', 'HEAD', '--bogus']), 2, 'INVALID_ARGUMENTS');
  });

  it('GIT_NOT_FOUND when Git is not on the PATH', () => {
    // A PATH that holds only Node's own folder.
    const env = {
      ...process.env,
      PATH: dirname(process.execPath),
      Path: dirname(process.execPath),
    };

    expectFailure(runner(['index', repo, '--ref', 'HEAD'], env), 1, 'GIT_NOT_FOUND');
  });

  it('INTERNAL_ERROR when a step throws something unexpected', async () => {
    const result = await main(['index', repo, '--ref', 'HEAD'], {
      indexRepository: async () => {
        throw new Error(`boom at ${repo}`);
      },
    });

    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toMatch(/^INTERNAL_ERROR: .+\n$/);
    expect(result.stderr).not.toContain('boom');
    expect(result.stderr).not.toContain(repo);
    expect(result.stderr).not.toMatch(/^\s+at /m);
  });
});

describe('shell metacharacters in --ref (AC16)', () => {
  it('returns INVALID_REVISION and creates and changes nothing', { timeout: 60_000 }, () => {
    const marker = join(root, 'marker');
    const before = git(repo, 'status', '--porcelain=v1', '--ignored');

    const result = runner(['index', repo, '--ref', 'HEAD; echo x > marker']);
    const result2 = runner(['index', repo, '--ref', 'HEAD && echo x > marker']);
    const result3 = runner(['index', repo, '--ref', '$(echo x > marker)']);

    for (const r of [result, result2, result3]) expectFailure(r, 1, 'INVALID_REVISION');
    expect(existsSync(marker)).toBe(false);
    expect(existsSync(join(repo, 'marker'))).toBe(false);
    expect(git(repo, 'status', '--porcelain=v1', '--ignored')).toBe(before);
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(sha);
  });
});

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { AnalysisReportSchema } from '@cs/contracts';
import { analyzeRevisions } from '@cs/engine';
import { buildFixtureRepo, type FixtureRepo } from '@cs/fixtures-tools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { main } from '../src/main.ts';

// F08 T5: AC22. The numbers are those of AC2, worked out by hand in the spec. index.test.ts covers
// how the result of `main` becomes the output and the exit code of the process.

let repo: FixtureRepo;

beforeAll(() => {
  repo = buildFixtureRepo(
    fileURLToPath(new URL('../../../fixtures/mern-orders/', import.meta.url)),
  );
});

afterAll(() => {
  repo?.remove();
});

/** A commit with the files of head and no parent. */
function commitWithoutParent(): string {
  const identity = ['-c', 'user.name=T', '-c', 'user.email=t@example.com'];
  const run = spawnSync(
    'git',
    [...identity, 'commit-tree', `${repo.headSha}^{tree}`, '-m', 'unrelated'],
    { cwd: repo.path, encoding: 'utf8' },
  );
  if (run.status !== 0) throw new Error(run.stderr);
  return run.stdout.trim();
}

/** A failure prints one `CODE: message` line and no report. */
async function expectFailure(args: string[], exitCode: number, code: string) {
  const result = await main(['analyze', ...args]);

  expect(result).toMatchObject({ exitCode, stdout: '' });
  expect(result.stderr).toMatch(new RegExp(`^${code}: .+\\n$`));
  expect(result.stderr).not.toContain(repo.path);
}

describe('runner analyze (AC22)', { timeout: 30_000 }, () => {
  it('prints the report of mern-orders and exits with 0', async () => {
    const { path, baseSha, headSha } = repo;
    const result = await main(['analyze', path, '--base', baseSha, '--head', headSha]);

    expect(result.exitCode, result.stderr).toBe(0);
    expect(result.stderr).toBe('');
    const report = AnalysisReportSchema.parse(JSON.parse(result.stdout));
    expect(result.stdout).toBe(`${JSON.stringify(report, null, 2)}\n`);
    expect(report).toMatchObject({
      requestedBaseSha: baseSha,
      headSha,
      structuralImpactScore: 24.05,
      heuristicRiskScore: 16.03,
    });
    expect(report.changedEntities).toHaveLength(1);
    expect(report.impacts).toHaveLength(8);
    expect(report.baseEntities).toHaveLength(5);
    expect(report.headEntities).toHaveLength(5);
    // F09 AC2.
    expect(report.testFiles).toHaveLength(2);
    expect(report.testMappings).toHaveLength(1);
    expect(report.testRecommendations).toMatchObject([
      { testPath: 'server/test/orders.test.ts', rank: 1, distance: 4, status: 'resolved' },
    ]);
    expect(report.entitiesWithoutTests).toEqual([]);
    expect(report.limitations).toEqual([]);
  });

  it('takes the path relative to the folder of the caller, and the options in any order', async () => {
    const { path: cwd, baseSha, headSha } = repo;
    const result = await main(['analyze', '--head', headSha, '--base', baseSha, '.'], { cwd });

    expect(result.exitCode, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toMatchObject({ effectiveBaseSha: baseSha, headSha });
  });

  it('exits with 1 for an unknown ref', async () => {
    const { path, baseSha, headSha } = repo;

    await expectFailure([path, '--base', 'no-such', '--head', headSha], 1, 'INVALID_REVISION');
    await expectFailure([path, '--base', baseSha, '--head', 'no-such'], 1, 'INVALID_REVISION');
  });

  it('exits with 1 for two revisions with no common commit', async () => {
    const args = [repo.path, '--base', commitWithoutParent(), '--head', repo.headSha];

    await expectFailure(args, 1, 'NO_MERGE_BASE');
  });

  it.each([
    ['--base is missing', ['.', '--head', 'HEAD']],
    ['--head is missing', ['.', '--base', 'HEAD']],
    ['--head has no value', ['.', '--base', 'HEAD', '--head']],
    ['--base is given twice', ['.', '--base', 'HEAD', '--base', 'HEAD', '--head', 'HEAD']],
    ['the path is missing', ['--base', 'HEAD', '--head', 'HEAD']],
    ['the option of index is given', ['.', '--base', 'HEAD', '--head', 'HEAD', '--ref', 'HEAD']],
  ])('exits with 2 when %s', async (_name, args) => {
    await expectFailure(args, 2, 'INVALID_ARGUMENTS');
  });

  it('has an engine call that fails for a limit of 0', async () => {
    const { path, baseSha, headSha } = repo;

    for (const limits of [{ maxDepth: 0 }, { maxEntities: 0 }]) {
      await expect(analyzeRevisions(path, baseSha, headSha, limits)).rejects.toMatchObject({
        code: 'INVALID_LIMIT',
      });
    }
  });
});

import { fileURLToPath } from 'node:url';
import { RepositoryIndexSchema } from '@cs/contracts';
import { buildFixtureRepo, type FixtureRepo } from '@cs/fixtures-tools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { main } from '../src/main.ts';

// AC8 on the main sample project. The `pnpm` wiring is covered by index.test.ts.

let repo: FixtureRepo;

beforeAll(() => {
  repo = buildFixtureRepo(
    fileURLToPath(new URL('../../../fixtures/mern-orders/', import.meta.url)),
  );
});

afterAll(() => {
  repo?.remove();
});

describe('runner index on mern-orders', () => {
  it('prints an empty, valid index for the head commit', () => {
    const result = main(['index', repo.path, '--ref', 'HEAD']);

    expect(result.exitCode, result.stderr).toBe(0);
    const index = RepositoryIndexSchema.parse(JSON.parse(result.stdout));
    expect(index.commitSha).toBe(repo.headSha);
    expect(index.entities).toEqual([]);
    expect(index.diagnostics.map((d) => d.code)).toEqual(['NOT_IMPLEMENTED']);
  });
});

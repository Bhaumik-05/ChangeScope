import { fileURLToPath } from 'node:url';
import { buildFixtureRepo } from '@cs/fixtures-tools';
import { expect, it } from 'vitest';
import { compareRevisions } from '../../src/index.ts';

// F06 T3: AC22. Written by hand from the "mern-orders" table of the spec. Until F11, the schema is
// a variable. Its statement ends at `})`, before the semicolon.

it('reports exactly the changed schema of mern-orders (AC22)', { timeout: 60_000 }, async () => {
  const fixture = fileURLToPath(new URL('../../../../fixtures/mern-orders/', import.meta.url));
  const repo = buildFixtureRepo(fixture);
  try {
    const { changes } = await compareRevisions(repo.path, repo.baseSha, repo.headSha);
    const key = 'server|server/src/models/order.ts|variable|OrderSchema';

    expect(changes).toEqual({
      changedEntities: [
        {
          key,
          changeKind: 'modified',
          detailKinds: ['declaration'],
          baseId: `${repo.baseSha}:${key}`,
          headId: `${repo.headSha}:${key}`,
          baseRange: { startLine: 3, startColumn: 1, endLine: 11, endColumn: 3 },
          headRange: { startLine: 3, startColumn: 1, endLine: 12, endColumn: 3 },
        },
      ],
      limitations: [],
    });
  } finally {
    repo.remove();
  }
});

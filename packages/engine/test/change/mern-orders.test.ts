import { fileURLToPath } from 'node:url';
import { buildFixtureRepo } from '@cs/fixtures-tools';
import { expect, it } from 'vitest';
import { compareRevisions } from '../../src/index.ts';

// F06 T3: AC22, with the kinds that F11 gives. Written by hand from the specs. The statement ends at `})`, before the semicolon.

it('reports exactly the changed schema of mern-orders (AC22)', { timeout: 60_000 }, async () => {
  const fixture = fileURLToPath(new URL('../../../../fixtures/mern-orders/', import.meta.url));
  const repo = buildFixtureRepo(fixture);
  try {
    const { changes } = await compareRevisions(repo.path, repo.baseSha, repo.headSha);
    const key = 'server|server/src/models/order.ts|schema|OrderSchema';

    expect(changes).toEqual({
      changedEntities: [
        {
          key,
          changeKind: 'modified',
          detailKinds: ['schema'],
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

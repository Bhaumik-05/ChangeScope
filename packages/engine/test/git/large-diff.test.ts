import { describe, expect, it } from 'vitest';
import { readDiff } from '../../src/index.ts';
import { createRepo } from '../helpers/git-repo.ts';

// F02 AC14: a patch longer than any string Node can hold still gives every changed file.

describe('a very large diff', { timeout: 300_000 }, () => {
  it('lists every file with its hunks', async () => {
    const repo = createRepo();
    try {
      // 560 files of about 1 MB with one content, so Git stores them once. Their patch is longer
      // than 2^29 characters.
      const lines = 77_000;
      const big = 'line of text\n'.repeat(lines);
      const names = Array.from(
        { length: 560 },
        (_, i) => `data/f${String(i).padStart(3, '0')}.txt`,
      );
      const base = repo.commit('main', { 'z.js': 'a\n' });
      const head = repo.commit('main', {
        ...Object.fromEntries(names.map((name) => [name, big])),
        'z.js': 'b\n',
      });

      const { files } = await readDiff(repo.path, base, head);

      expect(files.map((file) => file.path)).toEqual([...names, 'z.js']);
      expect(files.filter((file) => file.linesAdded === lines)).toHaveLength(560);
      // The file after the large ones keeps its own hunk.
      expect(files.at(-1)?.hunks).toEqual([{ oldStart: 1, oldCount: 1, newStart: 1, newCount: 1 }]);
    } finally {
      repo.remove();
    }
  });
});

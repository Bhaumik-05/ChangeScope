import { type Comparison, compareRevisions } from '../../src/index.ts';
import { createRepo, type TestEntry } from '../helpers/git-repo.ts';

/**
 * Commits `base`, then `head` on top of it, and compares the two. The files of `head` are added to
 * those of `base`; `null` deletes one.
 */
export async function compareFiles(
  base: Record<string, TestEntry>,
  head: Record<string, TestEntry>,
): Promise<Comparison> {
  const repo = createRepo();
  try {
    const baseSha = repo.commit('main', base);
    const headSha = repo.commit('main', head);
    return await compareRevisions(repo.path, baseSha, headSha);
  } finally {
    repo.remove();
  }
}

/** Source text from its lines, so that a line number in a test can be counted. */
export const lines = (...text: string[]) => `${text.join('\n')}\n`;

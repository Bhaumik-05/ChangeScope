import type { AnalysisReport } from '@cs/contracts';
import { createRepo, type TestEntry } from '../helpers/git-repo.ts';
import { linked } from '../impact/helpers.ts';
import { reportOf, reportOfInput } from '../report/helpers.ts';

/** The `package.json` of a project that uses Vitest. */
export const vitest = { 'package.json': '{ "devDependencies": { "vitest": "5" } }\n' };

/** The report of two commits. The files of `edit` are added to those of `base`; `null` deletes one. */
export async function reportFor(
  base: Record<string, TestEntry>,
  edit: Record<string, TestEntry>,
): Promise<AnalysisReport> {
  const repo = createRepo();
  try {
    return await reportOf(repo.path, repo.commit('main', base), repo.commit('main', edit));
  } finally {
    repo.remove();
  }
}

/** `linked`, where each source whose name starts with `test` has a test file in both revisions. */
export function linkedTests(...args: Parameters<typeof linked>) {
  const input = linked(...args);
  const [links, , headLinks = links] = args;
  const testFiles = [...new Set([...links, ...headLinks].map((link) => link.split(' ')[0] ?? ''))]
    .filter((name) => name.startsWith('test'))
    .map((name) => ({ path: `${name}.js`, framework: 'vitest', package: '.' }));
  return { ...input, base: { ...input.base, testFiles }, head: { ...input.head, testFiles } };
}

export const reportOfLinks = (...args: Parameters<typeof linked>) =>
  reportOfInput(linkedTests(...args));

/** An entity as its revision, `base` or `head`, and its ID without the SHA. */
export function entityIn({ headSha }: AnalysisReport, id: string): string {
  const at = id.indexOf(':');
  return `${id.slice(0, at) === headSha ? 'head' : 'base'} ${id.slice(at + 1)}`;
}

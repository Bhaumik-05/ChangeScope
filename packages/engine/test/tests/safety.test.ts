import { mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { createRepo } from '../helpers/git-repo.ts';
import { reportOf } from '../report/helpers.ts';

// F09 AC7 (NFR-01): finding and ranking tests runs nothing of the repository.
it('runs no test, configuration, setup file or script', { timeout: 60_000 }, async () => {
  const repo = createRepo();
  try {
    const markers = join(repo.work, 'markers');
    mkdirSync(markers);
    const mark = (name: string) =>
      `require('node:fs').writeFileSync(${JSON.stringify(join(markers, name))}, '');\n`;
    const script = (name: string) => `node -e ${JSON.stringify(mark(name).trim())}`;
    const base = repo.commit('main', {
      'package.json': JSON.stringify({
        scripts: { postinstall: script('install'), pretest: script('pre'), test: script('test') },
        devDependencies: { jest: '30', vitest: '5' },
      }),
      'jest.config.js': `${mark('jest')}module.exports = { setupFiles: ['./setup.js'], testMatch: ['**/*.it.js'] };\n`,
      'vitest.config.ts': `${mark('vitest')}export default { test: { setupFiles: ['./setup.js'] } };\n`,
      'vitest.workspace.js': `${mark('workspace')}module.exports = [];\n`,
      'setup.js': mark('setup'),
      'price.js': 'export function price() {\n  return 1;\n}\n',
      'price.it.js': `${mark('it')}import { price } from './price.js';\nprice();\n`,
    });
    const head = repo.commit('main', {
      'price.js': 'export function price() {\n  return 2;\n}\n',
    });

    const report = await reportOf(repo.path, base, head);

    expect(readdirSync(markers)).toEqual([]);
    // The result is real: the configuration was read.
    expect(report.testRecommendations.map(({ testPath }) => testPath)).toEqual(['price.it.js']);
  } finally {
    repo.remove();
  }
});

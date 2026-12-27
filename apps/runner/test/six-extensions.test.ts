import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RepositoryIndexSchema } from '@cs/contracts';
import { buildGraph } from '@cs/engine';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { main } from '../src/main.ts';

// F05 AC17 (SRS §3.5, first row): one commit with all six extensions, indexed alone.

const sources = {
  'index.html': '<!doctype html>\n<script type="module" src="./main.jsx"></script>\n',
  'main.jsx': "import { App } from './App.tsx';\nexport const root = <App />;\n",
  'App.tsx': "import { total } from './total.ts';\nexport const App = () => <p>{total([1])}</p>;\n",
  'total.ts':
    "import { add } from './add.js';\nexport const total = (n: number[]) => n.reduce(add, 0);\n",
  'add.js': 'export function add(a, b) {\n  return a + b;\n}\n',
  'styles.css': '.banner {\n  color: red;\n}\n',
};
const paths = Object.keys(sources).sort();

let work: string;
let repo: string;

function git(...args: string[]): string {
  // No inherited `GIT_*` variable and no configuration of this machine changes the repository.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.toUpperCase().startsWith('GIT_')),
  );
  const run = spawnSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], {
    cwd: repo,
    encoding: 'utf8',
    env: { ...env, GIT_CONFIG_GLOBAL: join(work, 'empty.gitconfig'), GIT_CONFIG_NOSYSTEM: '1' },
  });
  if (run.status !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr}`);
  return run.stdout.trim();
}

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), 'cs-six-'));
  writeFileSync(join(work, 'empty.gitconfig'), '');
  repo = join(work, 'repo');
  mkdirSync(repo);
  git('init', '--quiet', '--initial-branch=main');
  for (const [path, text] of Object.entries(sources)) writeFileSync(join(repo, path), text);
  git('add', '.');
  git('commit', '--quiet', '-m', 'one');
});

afterAll(() => {
  rmSync(work, { recursive: true, force: true });
});

describe('runner index on one commit with all six extensions (AC17)', () => {
  it('lists and parses every file and builds a graph', { timeout: 30_000 }, async () => {
    expect(git('rev-list', '--all', '--count')).toBe('1');
    expect(git('for-each-ref', '--format=%(refname)')).toBe('refs/heads/main');

    const result = await main(['index', repo, '--ref', 'main']);

    expect(result.exitCode, result.stderr).toBe(0);
    const index = RepositoryIndexSchema.parse(JSON.parse(result.stdout));
    expect(index.commitSha).toBe(git('rev-parse', 'main'));
    expect(index.files.map((f) => f.path).sort()).toEqual(paths);
    expect(index.diagnostics.map((d) => d.code)).not.toContain('PARSE_ERROR');

    const graph = buildGraph(index);
    const wholeFiles = graph.nodes
      .map((n) => n.entity)
      .filter((e) => e.kind === 'file' || e.kind === 'document');
    expect(wholeFiles.map((e) => `${e.path} ${e.kind}`).sort()).toEqual([
      'App.tsx file',
      'add.js file',
      'index.html document',
      'main.jsx file',
      'styles.css file',
      'total.ts file',
    ]);
  });
});

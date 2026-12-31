import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildFixtureRepo, type FixtureRepo } from '../src/index.ts';

// AC5: the same fixture gives the same commits, on every system and under any Git configuration.

const mernOrders = fileURLToPath(new URL('../../../fixtures/mern-orders/', import.meta.url));
const BASE_SHA = '8d3f96186a3e4716a891deaca8059e7945dab263';
const HEAD_SHA = '58647819fd8bdc776314e7d115cf09548c9ec590';

const repos: FixtureRepo[] = [];
const folders: string[] = [];

function build(fixture: string): FixtureRepo {
  const repo = buildFixtureRepo(fixture);
  repos.push(repo);
  return repo;
}

function folder(): string {
  const path = mkdtempSync(join(tmpdir(), 'cs-build-test-'));
  folders.push(path);
  return path;
}

function git(repo: FixtureRepo, ...args: string[]): string {
  const run = spawnSync('git', ['-C', repo.path, ...args], { encoding: 'utf8' });
  if (run.status !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr}`);
  return run.stdout;
}

afterEach(() => {
  vi.unstubAllEnvs();
  for (const repo of repos.splice(0)) repo.remove();
  for (const path of folders.splice(0)) rmSync(path, { recursive: true, force: true });
});

describe('buildFixtureRepo on mern-orders', { timeout: 30_000 }, () => {
  it('gives the commit SHAs written here, both times', () => {
    const first = build(mernOrders);
    const second = build(mernOrders);

    expect([first.baseSha, first.headSha]).toEqual([BASE_SHA, HEAD_SHA]);
    expect([second.baseSha, second.headSha]).toEqual([BASE_SHA, HEAD_SHA]);
  });

  it('ignores the developer Git configuration and GIT_* variables', () => {
    const config = join(folder(), 'gitconfig');
    writeFileSync(config, '[commit]\n\tgpgsign = true\n[core]\n\tautocrlf = true\n');
    const elsewhere = join(folder(), 'elsewhere');
    vi.stubEnv('GIT_CONFIG_GLOBAL', config);
    vi.stubEnv('GIT_DIR', elsewhere);
    vi.stubEnv('GIT_AUTHOR_NAME', 'Somebody Else');

    const repo = build(mernOrders);

    expect([repo.baseSha, repo.headSha]).toEqual([BASE_SHA, HEAD_SHA]);
    expect(existsSync(elsewhere)).toBe(false);
  });

  it('puts head on top of base and points HEAD at it', () => {
    const repo = build(mernOrders);
    vi.stubEnv('GIT_DIR', undefined);

    expect(git(repo, 'rev-parse', 'HEAD').trim()).toBe(repo.headSha);
    expect(git(repo, 'rev-parse', 'HEAD^').trim()).toBe(repo.baseSha);
  });

  it('holds all six file types, each with mode 100644', () => {
    const repo = build(mernOrders);

    for (const sha of [repo.baseSha, repo.headSha]) {
      const entries = git(repo, 'ls-tree', '-r', sha).trim().split('\n');
      const extensions = new Set(entries.map((entry) => extname(entry)));
      for (const extension of ['.js', '.jsx', '.ts', '.tsx', '.html', '.css']) {
        expect(extensions).toContain(extension);
      }
      expect(entries.filter((entry) => !entry.startsWith('100644 blob '))).toEqual([]);
    }
  });

  it('changes only the Order schema file between base and head', () => {
    const repo = build(mernOrders);
    const changed = git(repo, 'diff', '--name-status', repo.baseSha, repo.headSha).trim();

    expect(changed).toBe('M\tserver/src/models/order.ts');
  });
});

describe('buildFixtureRepo', { timeout: 30_000 }, () => {
  it('turns CRLF into LF', () => {
    const fixture = folder();
    for (const side of ['base', 'head']) {
      mkdirSync(join(fixture, side));
      writeFileSync(join(fixture, side, 'a.ts'), `// ${side}\r\nexport const a = 1;\r\n`);
    }

    const repo = build(fixture);

    expect(git(repo, 'show', `${repo.headSha}:a.ts`)).toBe('// head\nexport const a = 1;\n');
  });
});

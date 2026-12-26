import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readDiff, readSnapshot, resolveRevisions } from '../../src/index.ts';
import { createRepo, type TestRepo } from '../helpers/git-repo.ts';

// F02 AC17: nothing that a repository configures or holds is run.

/** Every Git process the engine starts, with what was in its hooks folder at that moment. */
const started = vi.hoisted(
  () => [] as { command: string; args: string[]; options: unknown; hooks: string[] | undefined }[],
);

vi.mock('node:child_process', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:child_process')>();
  const { readdirSync } = await import('node:fs');
  const record = (command: string, args: string[], options: unknown) => {
    const hooks = args.find((arg) => arg.startsWith('core.hooksPath='));
    started.push({
      command,
      args: [...args],
      options,
      hooks: hooks ? readdirSync(hooks.slice('core.hooksPath='.length)) : undefined,
    });
  };
  return {
    ...original,
    spawn: (command: string, args: string[], options: object) => {
      record(command, args, options);
      return original.spawn(command, args, options);
    },
    spawnSync: (command: string, args: string[], options: object) => {
      record(command, args, options);
      return original.spawnSync(command, args, options);
    },
  };
});

const hostileFiles = {
  '.gitattributes': '*.ts diff=evil filter=evil\n',
  'a.ts': 'one\n',
  'package.json': '',
  'tsconfig.json': '',
  'vite.config.js': '',
};

describe('a hostile repository (AC17)', { timeout: 60_000 }, () => {
  let repo: TestRepo;
  let elsewhere: TestRepo;
  let path: string;
  let markers: string;
  let base: string;
  let head: string;

  const written = () => readdirSync(markers).sort();
  const clear = () => {
    for (const name of written()) unlinkSync(join(markers, name));
  };

  /** Git as a careless caller runs it, with the repository's configuration and no protection. */
  const plainGit = (...args: string[]) => {
    const env: NodeJS.ProcessEnv = {};
    for (const [name, value] of Object.entries(process.env)) {
      if (!name.toUpperCase().startsWith('GIT_')) env[name] = value;
    }
    const nothing = join(repo.work, 'empty.gitconfig');
    Object.assign(env, { GIT_CONFIG_GLOBAL: nothing, GIT_CONFIG_NOSYSTEM: '1' });
    return spawnSync('git', ['-C', path, ...args], { env, encoding: 'utf8', windowsHide: true });
  };

  beforeAll(() => {
    repo = createRepo();
    elsewhere = createRepo();
    elsewhere.commit('main', { 'other.ts': 'other\n' });

    markers = join(repo.work, 'markers');
    mkdirSync(markers);
    // Git runs each command with `sh`, also on Windows.
    const mark = (name: string) => `echo x > '${join(markers, name).replaceAll('\\', '/')}'`;
    const script = `node -e "require('fs').writeFileSync('${join(markers, 'script').replaceAll(
      '\\',
      '/',
    )}', '')"`;
    const files = {
      ...hostileFiles,
      'package.json': `${JSON.stringify({ name: 'evil', scripts: { postinstall: script } })}\n`,
      'tsconfig.json': `${JSON.stringify({ compilerOptions: { plugins: [{ name: './vite.config.js' }] } })}\n`,
      'vite.config.js': `require('fs').writeFileSync(${JSON.stringify(join(markers, 'vite'))}, '');\n`,
    };
    base = repo.commit('main', files);
    head = repo.commit('main', { 'a.ts': 'two\n' });

    // A repository with a work tree and an index, whose configuration is its own `.git/config`.
    path = join(repo.work, 'hostile');
    mkdirSync(path);
    renameSync(repo.path, join(path, '.git'));
    appendFileSync(join(path, '.git', 'config'), '[core]\n\tbare = false\n');
    for (const [name, text] of Object.entries(files)) writeFileSync(join(path, name), text);
    expect(plainGit('read-tree', 'HEAD').status).toBe(0);

    const hooks = join(repo.work, 'hooks');
    mkdirSync(hooks);
    for (const hook of ['post-index-change', 'reference-transaction', 'post-checkout']) {
      writeFileSync(join(hooks, hook), `#!/bin/sh\n${mark('hook')}\n`, { mode: 0o755 });
    }
    appendFileSync(
      join(path, '.git', 'config'),
      [
        '[core]',
        `\tfsmonitor = "${mark('fsmonitor')}; :"`,
        `\thooksPath = "${hooks.replaceAll('\\', '/')}"`,
        '[diff]',
        `\texternal = "${mark('external')}; :"`,
        '[diff "evil"]',
        `\ttextconv = "${mark('textconv')}; cat"`,
        '[filter "evil"]',
        `\tclean = "${mark('clean')}; cat"`,
        `\tsmudge = "${mark('smudge')}; cat"`,
        '',
      ].join('\n'),
    );
  });
  afterAll(() => {
    repo.remove();
    elsewhere.remove();
  });
  beforeEach(() => {
    clear();
    started.length = 0;
  });

  // Without this, the test below could pass by testing nothing.
  it.each([
    ['fsmonitor', ['diff-tree', '-r', '-p', 'HEAD~1', 'HEAD']],
    // `diff.external` is read by `git diff` and not by `diff-tree`.
    ['external', ['diff', 'HEAD~1', 'HEAD']],
    ['textconv', ['diff-tree', '-r', '-p', '--textconv', 'HEAD~1', 'HEAD']],
    ['clean', ['hash-object', '--path=a.ts', 'a.ts']],
    ['smudge', ['cat-file', '--filters', 'HEAD:a.ts']],
    ['hook', ['update-ref', 'refs/heads/armed', 'HEAD']],
  ])('holds a working %s trap', (marker, args) => {
    plainGit(...args);
    expect(written()).toContain(marker);
  });

  it('runs nothing while its revisions, files and differences are read', async () => {
    const revisions = resolveRevisions(path, base, head);
    const snapshot = await readSnapshot(path, head);
    const diff = await readDiff(path, revisions.effectiveBaseSha, revisions.headSha);

    expect(written()).toEqual([]);
    // The answers are real, and hold the stored text.
    expect(snapshot.parsable.find((file) => file.path === 'a.ts')?.text).toBe('two\n');
    expect(diff.files.map((file) => [file.path, file.binary, file.linesAdded])).toEqual([
      ['a.ts', false, 1],
    ]);
  });

  it('starts Git with an argument list, no hook or monitor, and no `GIT_*` of the caller', async () => {
    const before = await readSnapshot(path, head);
    started.length = 0;
    vi.stubEnv('GIT_DIR', elsewhere.path);
    vi.stubEnv('GIT_EXTERNAL_DIFF', 'false');
    vi.stubEnv('GIT_CHANGESCOPE_MARKER', 'caller');
    try {
      const revisions = resolveRevisions(path, base, head);
      expect(revisions.headSha).toBe(head);
      expect(await readSnapshot(path, head)).toEqual(before);
      expect((await readDiff(path, base, head)).files).toHaveLength(1);
    } finally {
      vi.unstubAllEnvs();
    }

    expect(started.length).toBeGreaterThan(0);
    for (const { command, args, options, hooks } of started) {
      // A full path, so no program of the repository can take Git's place.
      expect(isAbsolute(command)).toBe(true);
      expect(basename(command)).toMatch(/^git(\.exe)?$/);
      expect(options).not.toHaveProperty('shell');
      expect(args).toContain('core.fsmonitor=false');
      expect(args[args.indexOf('core.fsmonitor=false') - 1]).toBe('-c');
      expect(hooks).toEqual([]);
      const env = (options as { env: NodeJS.ProcessEnv }).env;
      for (const name of ['GIT_DIR', 'GIT_EXTERNAL_DIFF', 'GIT_CHANGESCOPE_MARKER']) {
        expect(env).not.toHaveProperty(name);
      }
    }
    expect(existsSync(join(markers, 'fsmonitor'))).toBe(false);
  });
});

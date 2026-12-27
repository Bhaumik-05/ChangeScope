import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RepositoryIndexSchema } from '@cs/contracts';
import { buildGraph } from '@cs/engine';
import { buildFixtureRepo, type FixtureRepo } from '@cs/fixtures-tools';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { main } from '../src/main.ts';

// F05 AC18: the same repository gives the same bytes, and one broken file does not stop the rest.

const mernOrders = fileURLToPath(new URL('../../../fixtures/mern-orders/', import.meta.url));

const brokenSources = {
  'broken.ts': 'export function intact() {}\n\nexport function broken( {\n',
  'total.ts': 'export function total() {\n  return 0;\n}\n',
  'app.ts':
    "import { total } from './total.ts';\n\nexport function app() {\n  return total();\n}\n",
};

let work: string;
let orders: FixtureRepo;
let broken: FixtureRepo;

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), 'cs-determinism-'));
  for (const side of ['base', 'head']) {
    mkdirSync(join(work, 'broken', side), { recursive: true });
    for (const [path, text] of Object.entries(brokenSources)) {
      writeFileSync(join(work, 'broken', side, path), text);
    }
  }
  orders = buildFixtureRepo(mernOrders);
  broken = buildFixtureRepo(join(work, 'broken'));
});

afterAll(() => {
  orders?.remove();
  broken?.remove();
  rmSync(work, { recursive: true, force: true });
});

describe('runner index (AC18)', { timeout: 30_000 }, () => {
  it('prints identical bytes for copies of a repository in different folders', async () => {
    const copies = [join(work, 'copy-a', 'deeper'), join(work, 'copy-b')];
    for (const copy of copies) cpSync(orders.path, copy, { recursive: true });

    // Each run starts inside its own copy, so the folder differs in every way it can.
    const [a, b] = await Promise.all(
      copies.map((cwd) => main(['index', '.', '--ref', orders.headSha], { cwd })),
    );

    expect(a?.exitCode, a?.stderr).toBe(0);
    expect(RepositoryIndexSchema.parse(JSON.parse(a?.stdout ?? '')).dependencies).not.toEqual([]);
    expect(b?.stdout).toBe(a?.stdout);
  });

  it('reports PARSE_ERROR for a broken file and still graphs the others', async () => {
    const result = await main(['index', broken.path, '--ref', 'HEAD']);

    expect(result.exitCode, result.stderr).toBe(0);
    const index = RepositoryIndexSchema.parse(JSON.parse(result.stdout));
    const errors = index.diagnostics.filter((d) => d.code === 'PARSE_ERROR');
    expect([...new Set(errors.map((d) => d.path))]).toEqual(['broken.ts']);

    const graph = buildGraph(index);
    const app = graph.nodeByKey('.|app.ts|function|app');
    const total = graph.nodeByKey('.|total.ts|function|total');
    expect(graph.outgoing(app?.id ?? '').map((e) => `${e.type} ${e.targetId}`)).toContain(
      `CALLS ${total?.id}`,
    );
    expect(graph.nodeByKey('.|broken.ts|function|intact')).toBeDefined();
    expect(graph.nodeByKey('.|broken.ts|function|broken')).toBeUndefined();
  });
});

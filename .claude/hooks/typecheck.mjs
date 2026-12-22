// Runs when Claude finishes a turn. If TypeScript files have uncommitted changes, they must type-check.
// Exit code 2 sends the errors back to Claude. Does nothing until F01 adds a "typecheck" script.
import { execSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

process.chdir(process.env.CLAUDE_PROJECT_DIR ?? process.cwd());
if (!existsSync('package.json')) process.exit(0);
if (!JSON.parse(readFileSync('package.json', 'utf8')).scripts?.typecheck) process.exit(0);

const changed = execSync('git status --porcelain -uall', { encoding: 'utf8' });
if (!/\.(ts|tsx|mts|cts)"?$/m.test(changed)) process.exit(0);

const run = spawnSync('pnpm run typecheck', { shell: true, encoding: 'utf8' });
if (run.status !== 0) {
  console.error(`Type check failed:\n${run.stdout}${run.stderr}`);
  process.exit(2);
}

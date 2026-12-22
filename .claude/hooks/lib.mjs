// Shared by the hooks: finds the feature of the current branch and its spec status.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const root = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();

export function branch() {
  try {
    return execFileSync('git', ['branch', '--show-current'], { cwd: root, encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

export function feature(name = branch()) {
  const id = name.match(/F\d{2}/)?.[0];
  if (!id) return null;
  const specs = join(root, 'documents', 'specs');
  const folder = existsSync(specs) ? readdirSync(specs).find((d) => d.startsWith(`${id}-`)) : undefined;
  if (!folder) return { id, status: 'Not started' };
  const read = (f) => (existsSync(join(specs, folder, f)) ? readFileSync(join(specs, folder, f), 'utf8') : '');
  const status = read('spec.md').match(/\*\*Status:\*\*\s*(\w+)/)?.[1] ?? 'Unknown';
  const tasks = [...read('plan.md').matchAll(/^- \[([ x])\] (.*)$/gm)];
  return { id, folder, status, done: tasks.filter((t) => t[1] === 'x').length, total: tasks.length, next: tasks.find((t) => t[1] === ' ')?.[2] };
}

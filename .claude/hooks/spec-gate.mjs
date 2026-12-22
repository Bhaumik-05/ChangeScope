// Before an edit: product code may change only on a feature branch whose plan is approved.
// Branches containing "/fix-" are allowed for small repairs after a feature has shipped.
import { readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { branch, feature, root } from './lib.mjs';

const input = JSON.parse(readFileSync(0, 'utf8'));
const target = input.tool_input?.file_path ?? input.tool_input?.notebook_path;
if (!target) process.exit(0);
const path = relative(root, isAbsolute(target) ? target : resolve(input.cwd ?? root, target)).replaceAll('\\', '/');
if (!/^(packages|apps|services|fixtures)\//.test(path)) process.exit(0);

const name = branch();
if (name.includes('/fix-')) process.exit(0);
const f = feature(name);
const block = (why) => {
  console.error(`Blocked by spec-gate: ${why} Do not work around this. Tell the developer.`);
  process.exit(2);
};
if (!f) block(`branch "${name}" names no feature. Use a branch such as raj/F02-git-ingestion.`);
if (!['Planned', 'Building', 'Verified'].includes(f.status)) block(`${f.id} has status "${f.status}". Its spec and plan must be approved with /cs-approve first.`);

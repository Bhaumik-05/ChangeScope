import { fileURLToPath } from 'node:url';
import { runLimited } from './limited.ts';

const script = fileURLToPath(new URL('./engine-process.ts', import.meta.url));
const result = await runLimited(script, process.argv.slice(2));
process.stdout.write(result.stdout);
process.stderr.write(result.stderr);
process.exitCode = result.exitCode;

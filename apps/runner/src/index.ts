import { main } from './main.ts';

// pnpm sets INIT_CWD to the folder the person typed the command in.
const result = await main(process.argv.slice(2), { cwd: process.env.INIT_CWD ?? process.cwd() });
process.stdout.write(result.stdout);
process.stderr.write(result.stderr);
process.exitCode = result.exitCode;

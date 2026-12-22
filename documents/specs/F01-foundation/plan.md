# F01 — Plan

## Approach

Build the workspace first, then contracts, fixture and runner in parallel, and join them in the last task. Contracts are Zod 4 schemas in one package that everything else imports. The fixture helper creates real Git repositories in a temporary folder, because the engine reads Git objects and not files.

Rejected: committing ready-made `.git` folders as fixtures. Git does not store nested repositories, and nobody could review them.

## Tools

| Need | Choice | Checked |
| --- | --- | --- |
| Lint and format | Biome | Its `noRestrictedImports` rule blocked an engine import from `apps` and from another package, and allowed contracts |
| Tests | Vitest | Supports Node.js 22 |
| Parsers | `web-tree-sitter` with the `.wasm` files of the grammar packages | Installs with pnpm and parses all six file types |
| Compiler | `typescript` 6 | Resolved a path alias from memory |

pnpm ignores the build scripts of the grammar packages. That is intended: only their `.wasm` files are used.

## Files

| Path | Change |
| --- | --- |
| `package.json`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `biome.json` | Workspace and scripts |
| `packages/contracts/src/` | Schemas, entity identity, error type |
| `packages/engine/src/index.ts` | Version and an empty index function |
| `packages/engine/test/toolchain.test.ts` | Parser and compiler check |
| `apps/runner/src/main.ts` | `index` command |
| `fixtures/mern-orders/` | `base/`, `head/`, `expected.json` |
| `packages/fixtures-tools/src/build-repo.ts` | Fixture helper |
| `.github/workflows/check.yml` | `pnpm check` on pull requests |

## Contract changes

Creates all contracts. Later changes need their own pull request.

## Tasks

T1 comes first. T2, T3 and T4 can be done by three people at the same time, each on a branch such as `raj/F01-T2-contracts`. T5 joins them.

- [ ] **T1** Workspace, scripts, Biome with the import rule, one passing test, CI workflow. Test: `pnpm check` on a fresh clone, and a file that breaks the import rule. Covers: AC1, AC6, AC9
- [ ] **T2** Contract schemas and types, entity key and ID functions, error type. Test: `packages/contracts/test/`. Covers: AC3, AC4, AC7
- [ ] **T3** `mern-orders` sources and the repository helper. Fix author, dates and line endings, and ignore the developer's Git settings. Test: `packages/fixtures-tools/test/`. Covers: AC5
- [ ] **T4** Toolchain test: parse one sample of each file type, and resolve one alias import from memory with TypeScript 6. Test: `packages/engine/test/toolchain.test.ts`. Covers: AC2
- [ ] **T5** `expected.json` for `mern-orders`, worked out by hand from SRS §3.3 and §3.4, and the runner's `index` command with a valid empty result. Test: `apps/runner/test/`. Covers: AC8
- [ ] **T6** Put the real commands and layout into `CLAUDE.md` and `README.md`. Test: follow them on a computer that has not built the project. Covers: AC1

## Riskiest assumption

Equal commit SHAs on Windows, macOS and Linux (AC5). Line endings and file modes differ between them, so T3 writes Git objects with fixed modes and `core.autocrlf=false`. Run the CI job on Windows as well as Linux.

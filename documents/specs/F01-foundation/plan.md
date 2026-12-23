# F01 — Plan

## Approach

A pnpm workspace whose packages export their `.ts` sources, so nothing is built: `tsc` only checks types, Vitest runs tests and `tsx` runs the runner. The order gives a working path early: workspace and CI, then the index contracts, then `runner index` from a Git repository to validated JSON. The report contracts, fixture and expected result follow.

Contracts are Zod 4 strict objects. The position, key, signature and shortening functions are pure and live beside the schemas. The fixture helper writes Git objects directly with fixed identity and dates, so no committed `.git` folder is needed.

Rejected: compiling each package to `dist/`, which adds a build step before every test. Also rejected: running TypeScript with Node's own type stripping, which needs Node 22.18 or later.

## Tools

Tried on 23 December 2026 in a throwaway workspace on Windows, with Node 24.19, pnpm 12.30.1 and Git 2.52. Nothing was tried on Linux or Node 22.

| Need | Choice | Result of the experiment |
| --- | --- | --- |
| Packages | pnpm 12.30.1, pinned in `packageManager` | **`pnpm install` fails** with `ERR_PNPM_IGNORED_BUILDS` until `allowBuilds` sets `esbuild` and the four grammar packages to `false`. It then succeeds. |
| Node | `engines`: `>=22.12`; CI uses 22 | Vitest 5.1.2 requires `^22.12.0` or later |
| Compiler | `typescript` 6.0.3 | Type-checks across workspace packages with `.ts` exports |
| Run | `tsx` 4.23 | Runs the entry across workspace packages |
| Tests | Vitest 5.1.2 | **It picks up test files under `fixtures/`**, so they must be excluded |
| Lint | Biome 2.6 `noRestrictedImports` | A negated `!@cs/contracts` group blocks allowed imports if mixed with path patterns. Two separate patterns work. Static imports and re-exports are caught; `require` or `import()` types may not be. |
| Parsers | `web-tree-sitter` 0.27.3 | All six types parse. Columns are UTF-16 and CRLF is handled. **A byte order mark is counted**, so the position function subtracts it. |
| Git config in the helper | An empty temporary file as `GIT_CONFIG_GLOBAL`, plus `GIT_CONFIG_NOSYSTEM=1` | `os.devNull` fails on Windows. With the empty file, commit SHAs match even when the other config sets signing and `autocrlf`. |
| Revision | `git rev-parse --verify --quiet --end-of-options <ref>^{commit}` | Status 1 for unknown or metacharacter refs, 128 outside a repository, `ENOENT` without Git |
| Runner through `pnpm` | `pnpm --silent runner` | Keeps exit codes and adds no output. `; & ^ %` and quotes did not reach a shell. Relative paths need `INIT_CWD`. |
| `pnpm` from a test | Spawn `process.env.npm_execpath` | `spawnSync('pnpm')` fails with `ENOENT` on Windows. A `PATH` holding only Node's folder simulates a missing Git. |

## Files

| Path | Change |
| --- | --- |
| `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `tsconfig.json`, `biome.json`, `vitest.config.ts` | Workspace, scripts, import rule. `fixtures/` is excluded from types, lint and tests. |
| `.gitattributes`, `.gitignore` | `* text=auto eol=lf`, because a checkout with `core.autocrlf=true` would change fixture bytes and fail the format check |
| `.github/workflows/check.yml` | `pnpm check` on Ubuntu and Windows, with `actions/checkout@v7`, `actions/setup-node@v7`, `pnpm/action-setup@v6` |
| `packages/contracts/src/` | `position.ts`, `identity.ts`, `source-text.ts`, `error.ts`, `index-types.ts`, `report-types.ts` |
| `packages/engine/src/` | Engine version, `git/resolve.ts`, `pipelines/index-repository.ts` |
| `apps/runner/src/main.ts` | Arguments, exit codes, output |
| `packages/fixtures-tools/src/` | Repository helper and the `expected.json` schema |
| `fixtures/mern-orders/` | `base/`, `head/`, `expected.json` |

## Contract changes

F01 creates `packages/contracts`, and F02 to F21 depend on it. **T2** (index types) and **T4** (report types) are the contract tasks. Merge each as its own pull request, T2 first, so F02, F03 and F05 can start before F01 is finished.

## Tasks

T1, then T2. After T2, three people can take T3, T4 and T5 with T7 at the same time. T6 needs T4 and T5. Branch names contain `F01`, such as `raj/F01-T3-runner`.

- [x] **T1** Workspace with the four packages, scripts, `.gitattributes`, `allowBuilds`, the two import rules and the CI workflow. The lint test writes a temporary bad file for each forbidden case and each allowed one. Show once on a pull request that a failing test turns both CI jobs red, and record the run link. Test: `packages/engine/test/lint-rule.test.ts`. Covers: AC1, AC6, AC9
  - CI proof (AC9): a failing test turned both CI jobs red: https://github.com/Bhaumik-05/ChangeScope/actions/runs/51344895203
- [x] **T2** Contracts for the index: positions, keys and IDs, source text and the signature builder, error type, `SourceFile`, `Entity`, `Dependency`, `UnresolvedReference`, `RepositoryIndex`. Test: `packages/contracts/test/index-types.test.ts`. Covers: AC3 (index types), AC4, AC7, AC11, AC14, AC17
- [x] **T3** `runner index` end to end: resolve the ref, build the empty index with `NOT_IMPLEMENTED`, map each failure to its exit and error code. Remove inherited `GIT_*` variables before calling Git. The test makes its own small repository. Test: `apps/runner/test/index.test.ts`. Covers: AC8, AC12, AC13, AC16
- [x] **T4** Report contracts: `ChangedEntity`, `Impact`, `EvidencePath`, `TestFile`, `TestMapping`, `TestRecommendation`, `AnalysisReport` with its own entity and unresolved shapes. The AC10 test walks a full sample and adds each forbidden field to every object in it. Test: `packages/contracts/test/report-types.test.ts`. Covers: AC3 (report types), AC10
- [x] **T5** `mern-orders` sources with the decoy, and the repository helper. The helper turns CRLF into LF and writes mode `100644`. Add the `runner index` run on `mern-orders`. Test: `packages/fixtures-tools/test/build-repo.test.ts`, `apps/runner/test/mern-orders.test.ts`. Covers: AC5, AC8
- [x] **T6** `expected.json`, worked out by hand from SRS §3.3 and §3.4, and its schema. Test: `packages/fixtures-tools/test/expected.test.ts`. Covers: AC15
- [x] **T7** Toolchain test: `typescript` is version 6 and one sample of each file type parses. Test: `packages/engine/test/toolchain.test.ts`. Covers: AC2
- [x] **T8** Put the real commands, including how to run one test, and the layout into `CLAUDE.md` and `README.md`. Follow them in a fresh clone. Run `pnpm check` on a Mac if anyone has one. Test: the fresh clone. Covers: AC1

## Notes on testing

- **AC9** cannot be a unit test. Its evidence is the recorded CI run from T1.
- **AC12, `INTERNAL_ERROR`:** no input causes it, so the test calls the runner's entry function with a step that throws. Every other row goes through `pnpm --silent runner`.

## Riskiest assumption

That Linux and Windows give the same commit SHAs (AC5). Only Windows was tried. T5 writes the expected SHAs into the test and CI runs it on both. If they differ, compare the blob IDs first: the likely cause is line endings or file modes.

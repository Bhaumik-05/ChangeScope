# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

ChangeScope is an AI-powered code change impact analyzer for **MERN applications**: a three-person, 12-week semester project. It indexes a Git revision or compares two, traces which entities a change may affect, ranks existing tests and estimates defect risk. "MERN" describes the repositories *under analysis*. ChangeScope itself uses TypeScript, Python, PostgreSQL, Neo4j and Redis.

## Where the truth lives

| Document | Decides |
| --- | --- |
| `documents/SRS01.md` (SRS 3.0) | Behaviour: FR/NFR IDs, dependency rules (§3.3), acceptance examples (§3.5), scoring (§3.6), ML features and evaluation (§4), limits (§5.1) |
| `documents/architecture/` | Structure: module boundaries, `contracts.md`, `pipeline.md`, `data-design.md`, `quality.md`, per-module designs in `modules/`. If it disagrees with the SRS, the SRS wins. |
| `documents/decisions/` | Why the design is as it is |
| `documents/ROADMAP.md` | Features F01–F21, schedule, gates G1–G4 |
| `documents/specs/F*/` | `spec.md` and `plan.md` per feature, including its status |

`documents/SRS00.md` is the superseded SRS 2.1. Do not design from it.

## Commands

You need Node.js 22.12 or later, pnpm and Git. pnpm switches to the version pinned in `package.json`. The Python service also needs [uv](https://docs.astral.sh/uv/) 0.14, which installs Python 3.14 itself. Run everything from the repository root. No database or queue is needed, and only `pnpm check:py` and the dataset builder need Python.

| Command | Use |
| --- | --- |
| `pnpm install` | Install dependencies |
| `pnpm check` | `typecheck`, `lint` and `test` together; CI runs it on pull requests, on Linux and Windows |
| `pnpm check:py` | `ruff`, `mypy --strict` and `pytest` for `services/intelligence`; CI runs them in a separate job |
| `pnpm typecheck` | Type-check with `tsc`; nothing is built |
| `pnpm lint` | Biome: lint, format and import rules |
| `pnpm exec biome check --write` | Apply Biome's safe fixes |
| `pnpm test` | All tests |
| `uv run --directory services/intelligence --locked python -m cs_intelligence.dataset.cli label --config datasets/v1/config.toml --clones data/clones --out data/run` | Label the dataset's commits (F13). Needs full clones at `data/clones/<owner>/<name>` and `GITHUB_TOKEN` or a cache of an earlier run |
| `pnpm test packages/contracts/test/index-types.test.ts` | One test file |
| `pnpm test -t "turns CRLF into LF"` | Tests whose name matches |
| `pnpm --silent runner index <path> --ref HEAD` | Internal runner, used until the CLI (F21) exists. It prints the index of the commit; styles, Express and HTTP links come with F10 and the next parts of F11. |
| `pnpm --silent runner analyze <path> --base <ref> --head <ref>` | Internal runner. It compares two revisions and prints the `AnalysisReport`, with the tests to run. |

Run the tests through `pnpm`, not `vitest` directly: the runner test needs it.

## Layout

What exists after F01 to F09, the MongoDB part of F11 and F13 T1–T9:

| Path | Holds |
| --- | --- |
| `packages/contracts/` | Zod schemas and types: index, report, positions, keys and errors |
| `packages/engine/` | The analysis engine. `indexRepository` runs F02, F03 and the resolvers of F04 and F11 |
| `packages/engine/src/git/` | F02: `resolveRevisions` (with the merge base), `readSnapshot` (the files of one commit with their types, packages, roles, layers, skip reasons and configuration files) and `readDiff` (changed files and hunks), all read from Git without checkout |
| `packages/engine/src/parse/` | F03: `parseSources` (async) turns the files of one revision into entities, limitations and per-file records, and `enclosingEntity` finds what holds a position. `indexRepository` runs it as the parse stage |
| `packages/engine/src/resolve/` | F04: `resolveScripts` links the JavaScript and TypeScript entities of one revision, with evidence, unresolved references and the external call count. Its resolvers share one `ScriptContext`, with one compiler program for each revision. It holds every TypeScript compiler call |
| `packages/engine/src/resolve/mongo/` | F11, part 1: `linkMongo` makes the `schema`, `model` and `collection` entities, with `USES_SCHEMA`, `READS` and `WRITES`. It replaces variables of F03 and links of F04 through `edits`, which `pipelines/apply-edits.ts` applies. Its `foundIn` tells F06 which files an entity was found through |
| `packages/engine/src/change/` | F06: `detectChanges` matches the entities of two indexed revisions and gives the changed ones, with detail kinds, fallback reasons and limitations. `pairedEvidence` gives their source texts apart from that result, for the same run only. It reads no syntax nodes: that stays in `parse/` |
| `packages/engine/src/impact/` | F07: `analyzeImpact` takes the result of `compareRevisions` and gives, for each revision, the affected entities with distance, one evidence path and the nearest causes, within the depth and entity limits. It also gives the combined list of both revisions and the limitations. It reads no source text |
| `packages/engine/src/score/` | F08: `scoreChanges` gives the structural impact and heuristic risk scores with their eight factors, counted as decision 0006 says. The weights and divisors are in `weights.ts`; a change to one of them, or to a counting rule, raises `ENGINE_VERSION`. `entitiesInCycles` is for F12 too |
| `packages/engine/src/tests/` | F09: `findTestFiles` finds the Jest and Vitest files of one revision, by import, name and the patterns of their configurations, and runs in the snapshot stage of `git/`. `recommendTests` links them to the changed and affected entities and ranks them with reasons. `patterns.ts` matches the patterns of the analyzed repository: never give one of those to `RegExp` |
| `packages/engine/src/pipelines/` | Stage types, `assembleIndex` (checks, drops bad edges, merges, sorts) and `runIndexing`, which take their stages as arguments; `compareRevisions` indexes the merge base and the head and detects the changes between them. `analyzeRevisions` (F08) also traces the impact, and `assembleReport` makes the sorted `AnalysisReport` with the scores, the recommended tests, only the entities it refers to and the limitations of every stage |
| `packages/engine/src/graph/` | `buildGraph` and `DependencyGraph`, `neighbours`, `GraphStore` and the in-memory store. It may not import `node:`, network or database packages, `apps` or other engine folders |
| `packages/engine/src/testing/` | `runStoreConformance`, exported as `@cs/engine/testing` for the other store (F17) |
| `packages/fixtures-tools/` | Builds a fixture into a temporary Git repository; schema of `expected.json` |
| `apps/runner/` | The `runner index` and `runner analyze` commands. The engine runs in a child process with a heap limit of 5,632 MB (`limited.ts`), which keeps the whole process within the 6 GB of SRS §5.1; out of memory gives `MEMORY_LIMIT_REACHED` |
| `services/intelligence/` | Python project (`cs_intelligence`). `dataset/` labels commits by SZZ (F13 Part A); `datasets/v1/` holds the real configuration; `data/` (clones, caches, label files) is never committed. Tests are in `tests/`, with a builder of small Git repositories and a fake GitHub; no test uses the network |
| `fixtures/mern-orders/` | The main sample project: `base/`, `head/` and the hand-written `expected.json` |

Tests are in the `test/` folder of each package or app, and in `tests/` of the Python project. `fixtures/` is data: it is not type-checked, linted, installed or run.

## Feature workflow

Product code is written one feature at a time: `/cs-spec` → `/cs-approve` → `/cs-plan` → `/cs-approve` → `/cs-build` (one task per run, test first) → `/cs-verify` → `/cs-ship`. `/cs-status` shows progress. Only a developer can start `/cs-approve`.

- The `spec-gate` hook blocks edits under `packages/`, `apps/`, `services/` and `fixtures/` unless the branch name contains a feature ID (for example `raj/F02-git-ingestion`) whose spec status is Planned, Building or Verified. Branches containing `/fix-` are exempt, for repairs to shipped features. Do not work around a block, for example by writing files from a shell.
- `/cs-verify` runs once per feature. Confirmed findings are fixed in one round, each with a test, and only those fixes are rechecked. The review agents do not run again. What is still open goes into the feature's `follow-ups.md`, and the feature can then be shipped.
- A Stop hook runs `typecheck` whenever TypeScript files have uncommitted changes.
- A change to `packages/contracts` goes in its own small pull request, because every feature depends on it.
- Commit messages use a tag prefix (`[ADD]`, `[IMP]`, `[UPD]`). `main` is the PR target and a teammate merges.

## Architecture

The target design is a modular monolith around one analysis engine library, plus one Python service. Folders that are not under "Layout" do not exist yet.

```text
packages/contracts/     Zod schemas and types; generated JSON Schema is checked by Python
packages/engine/src/    git/ parse/ resolve/ graph/ change/ impact/ tests/ score/ features/ pipelines/   (M02–M06)
apps/runner/ cli/ api/ web/   M09; the worker runs the engine in a child process
services/intelligence/  Python FastAPI: ML (M07) and Gemini (M08)
fixtures/               small projects with hand-written expected results
```

- Imports point one way: web, API, worker and CLI use the engine and contracts; the engine uses only the contracts. It has no network, database or queue, and runs offline.
- The worker is the only place that combines engine, ML and Gemini results. The engine report is saved before either optional step.
- Indexing: resolve SHA → read files from Git without checkout → Tree-sitter parse → extract entities → resolvers in order (JS/TS, styles, Express, HTTP clients, MongoDB) → graph.
- Comparison: the base is the **merge base**. Index base and head separately, detect changes, trace impact per revision, then rank tests, score and compute the 25 ML features.
- Entity `key` (package, path, kind, qualified name) matches across revisions; `id` adds the commit SHA.
- Graph edges point from consumer to what it uses, and impact follows them in reverse. Impact always runs in memory; Neo4j only persists and serves hosted graphs.

## Constraints that are easy to break

- Never execute the analyzed repository's code, scripts, hooks or JavaScript config, never install its dependencies, and never connect to its database. Call Git with an argument list, not through a shell.
- A false link is worse than a missing one. A shared name alone never creates an edge, and an ambiguous match becomes an unresolved reference with its candidates. HTTP and unique literal class matches are inferred, and so is a model looked up by its literal registered name, as is any path containing an inferred edge. Never join path steps across base and head.
- The same input and engine version must give byte-identical JSON: sort lists by ID and keep timestamps outside the compared part.
- A missing ML or AI result is a status with a reason, never a zero score.
- The 25 features are computed only in the engine, never reimplemented in Python.
- Gemini only summarizes evidence and suggests scenarios. It runs for public repositories only, receives opaque IDs instead of names, never source or diffs, and never falls back to paid inference.
- Reports store ranges and hashes, not source text.
- Fixture expected results are worked out by hand, never pasted from engine output.

## Toolchain pins

- `typescript` **6**, not latest: version 7 removed the Compiler API. Keep all compiler calls in `packages/engine/src/resolve/`.
- `web-tree-sitter` with the `.wasm` files from the grammar packages, not native `tree-sitter` (the grammars' peer dependencies conflict).
- Native `git` with bare clones for remote repositories.

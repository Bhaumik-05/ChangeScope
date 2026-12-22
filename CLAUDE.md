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

**No code or `package.json` exists yet.** Feature F01 (`documents/specs/F01-foundation/`) creates the workspace. Its plan defines a pnpm workspace on Node.js 22+ with Biome and Vitest:

| Command | Use |
| --- | --- |
| `pnpm check` | `typecheck`, `lint` and `test` together; CI runs it on pull requests |
| `pnpm typecheck`, `pnpm lint`, `pnpm test` | Each on its own |
| `pnpm runner index <path> --ref HEAD` | Internal runner, used until the CLI (F21) exists |

Replace this section with verified commands, including how to run a single test, when F01 lands.

## Feature workflow

Product code is written one feature at a time: `/cs-spec` → `/cs-approve` → `/cs-plan` → `/cs-approve` → `/cs-build` (one task per run, test first) → `/cs-verify` → `/cs-ship`. `/cs-status` shows progress. Only a developer can start `/cs-approve`.

- The `spec-gate` hook blocks edits under `packages/`, `apps/`, `services/` and `fixtures/` unless the branch name contains a feature ID (for example `raj/F02-git-ingestion`) whose spec status is Planned, Building or Verified. Branches containing `/fix-` are exempt, for repairs to shipped features. Do not work around a block, for example by writing files from a shell.
- Once a `typecheck` script exists, a Stop hook runs it whenever TypeScript files have uncommitted changes.
- A change to `packages/contracts` goes in its own small pull request, because every feature depends on it.
- Commit messages use a tag prefix (`[ADD]`, `[IMP]`, `[UPD]`). `main` is the PR target and a teammate merges.

## Architecture

A modular monolith around one analysis engine library, plus one Python service:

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
- A false link is worse than a missing one. A shared name alone never creates an edge, and an ambiguous match becomes an unresolved reference with its candidates. HTTP and unique literal class matches are inferred, as is any path containing an inferred edge. Never join path steps across base and head.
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

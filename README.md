# ChangeScope

AI-powered code change impact analysis.

ChangeScope helps developers understand what a code change affects before it is merged. It analyzes a diff, maps it to the surrounding code, and reports which parts of the codebase are likely to be impacted.

## Project Status

🚧 In early development. The engine foundation (F01) is complete and verified (macOS not tested). Git ingestion (F02), parsing and entities (F03), JavaScript/TypeScript links (F04), graph indexing (F05), change detection (F06), impact analysis (F07), scores with the engine report (F08) and test recommendation (F09) are complete and verified.

## Timeline

| Week | Focus | Status |
|------|-------|--------|
| Week 1 | Defined project scope | ✅ Done |
| Week 2 | Feature Description and Documentation: UML use case diagram and specifications, learning notes | ✅ Done |
| Week 3 | Architecture, roadmap and UML/ER diagrams; Claude Code setup; foundation (F01): workspace, shared contracts, internal runner, MERN fixture and CI; Git ingestion (F02); parsing and entities (F03); JavaScript/TypeScript links (F04); graph indexing (F05); change detection (F06); impact and evidence paths (F07); scores and engine report (F08); test recommendation (F09) | 🚧 In progress |

### Week 3 (18–26 December)

- **Design and planning:** architecture documents, design decisions, roadmap, updated SRS, and UML, ER and class diagrams.
- **Development setup:** Claude Code skills, hooks, agents and MCP configuration; Tree-sitter concept notes.
- **F01 Foundation (verified, macOS not tested):** pnpm workspace with import rules and CI, shared index and report contracts, `runner index` command, `mern-orders` fixture with its expected result, and toolchain tests.
- **F02 Git ingestion (verified):** revision resolution with the merge base, the files of one commit with their types, packages, roles and skip reasons, and changed files with their hunks, all read from Git without checkout. Remote repositories are not supported yet.
- **F03 Parsing and entities (verified):** spec and plan approved; all 9 build tasks done, covering JavaScript/TypeScript declarations, React components and hooks, signatures and complexity, content hashes, CSS, HTML, and import/export records, followed by fixes from several rounds of verification.
- **F04 JavaScript/TypeScript links (verified):** imports, calls, references, rendered components and hook uses between `.js`, `.jsx`, `.ts` and `.tsx` entities, with the source ranges that prove each one. What cannot be resolved is listed with a reason.
- **F05 Graph indexing (verified):** input validation, dependency graph, neighbour queries with limits, graph store with an in-memory version, and indexing of a real commit, which the runner prints.
- **F06 Change detection (verified):** the entities that were added, modified or deleted between two revisions, also through file renames, with the kind of each change. Files that could not be read fully are reported as limitations.
- **F07 Impact and evidence paths (verified):** the entities that a change may affect in each revision, with their distance, one evidence path and the nearest causes, within a depth and an entity limit. Callers that could not be followed are reported as limitations.
- **F08 Scores and engine report (verified):** one report of a comparison, printed by `runner analyze`: what changed, what it may affect, a structural impact and a heuristic risk score with the eight factors behind them, and what the analysis could not do.
- **F09 Test recommendation (verified, one criterion open):** the existing Jest and Vitest files worth running after a change, best first, each with a reason, and the changed or affected entities that no known test reaches. Test configurations are read as text and never run. A test file is not recommended yet when the edit only deletes code from it.

## Documentation

- [Requirements (SRS 3.0)](documents/SRS01.md)
- [Architecture](documents/architecture/README.md)
- [Roadmap](documents/ROADMAP.md): features, schedule and how each feature is built
- [Decisions](documents/decisions/)
- [UML and ER diagrams](documents/uml/)
- [Claude Code setup](documents/CLAUDE_CODE_SETUP.md)
- [Learnings](learnings/): concept notes

## Team

- [Bhaumik-05](https://github.com/Bhaumik-05)
- [RajTM2316](https://github.com/RajTM2316)
- [dhruvrajsinh9765](https://github.com/dhruvrajsinh9765)

## Getting Started

You need Node.js 22.12 or later, [pnpm](https://pnpm.io) and Git.

```bash
git clone https://github.com/Bhaumik-05/ChangeScope.git
cd ChangeScope
pnpm install
pnpm check
```

`pnpm check` type-checks, lints and runs all tests. To run one test file:

```bash
pnpm test packages/contracts/test/index-types.test.ts
```

To try the internal runner on this repository:

```bash
pnpm --silent runner index . --ref HEAD
```

It prints the index of the commit as JSON: its files, entities, links, unresolved references and diagnostics. It only reads from Git and runs nothing from the repository. Links through styles, Express routes, HTTP clients and MongoDB are not found yet.

To compare two revisions:

```bash
pnpm --silent runner analyze . --base <ref> --head <ref>
```

It prints a report as JSON: the changed entities, what they may affect and through which links, two scores with their factors, the existing Jest and Vitest tests worth running with a reason for each, the entities that no known test reaches, and the limitations. No test is run. The base is the last commit that both revisions share.

| Folder | Holds |
| --- | --- |
| `packages/contracts` | Shared schemas and types |
| `packages/engine` | The analysis engine |
| `packages/fixtures-tools` | Test helpers for sample projects |
| `apps/runner` | The internal command-line runner |
| `fixtures` | Sample projects with hand-written expected results |

To set up Claude Code, see [Claude Code setup](documents/CLAUDE_CODE_SETUP.md).

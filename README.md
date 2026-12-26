# ChangeScope

AI-powered code change impact analysis.

ChangeScope helps developers understand what a code change affects before it is merged. It analyzes a diff, maps it to the surrounding code, and reports which parts of the codebase are likely to be impacted.

## Project Status

🚧 In early development. The engine foundation (F01) is complete and verified (macOS not tested). Git ingestion (F02) and parsing and entities (F03) are complete and verified, and graph indexing (F05) is being built.

## Timeline

| Week | Focus | Status |
|------|-------|--------|
| Week 1 | Defined project scope | ✅ Done |
| Week 2 | Feature Description and Documentation: UML use case diagram and specifications, learning notes | ✅ Done |
| Week 3 | Architecture, roadmap and UML/ER diagrams; Claude Code setup; foundation (F01): workspace, shared contracts, internal runner, MERN fixture and CI; Git ingestion (F02); parsing and entities (F03); graph indexing (F05) | 🚧 In progress |

### Week 3 (18–26 December)

- **Design and planning:** architecture documents, design decisions, roadmap, updated SRS, and UML, ER and class diagrams.
- **Development setup:** Claude Code skills, hooks, agents and MCP configuration; Tree-sitter concept notes.
- **F01 Foundation (verified, macOS not tested):** pnpm workspace with import rules and CI, shared index and report contracts, `runner index` command, `mern-orders` fixture with its expected result, and toolchain tests.
- **F02 Git ingestion (verified):** revision resolution with the merge base, the files of one commit with their types, packages, roles and skip reasons, and changed files with their hunks, all read from Git without checkout. Remote repositories are not supported yet.
- **F03 Parsing and entities (verified):** spec and plan approved; all 9 build tasks done, covering JavaScript/TypeScript declarations, React components and hooks, signatures and complexity, content hashes, CSS, HTML, and import/export records, followed by fixes from several rounds of verification.
- **F05 Graph indexing (in progress):** spec, plan and ADR 0003; input validation, dependency graph, neighbour queries with limits, graph store with an in-memory version, and the `runIndexing` pipeline.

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

Analysis is not implemented yet, so it prints an empty index with a `NOT_IMPLEMENTED` note.

| Folder | Holds |
| --- | --- |
| `packages/contracts` | Shared schemas and types |
| `packages/engine` | The analysis engine |
| `packages/fixtures-tools` | Test helpers for sample projects |
| `apps/runner` | The internal command-line runner |
| `fixtures` | Sample projects with hand-written expected results |

To set up Claude Code, see [Claude Code setup](documents/CLAUDE_CODE_SETUP.md).

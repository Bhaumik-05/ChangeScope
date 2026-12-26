# ChangeScope

AI-powered code change impact analysis.

ChangeScope helps developers understand what a code change affects before it is merged. It analyzes a diff, maps it to the surrounding code, and reports which parts of the codebase are likely to be impacted.

## Project Status

🚧 In early development. The engine foundation (F01) is complete and verified (macOS not tested). Work on parsing (F03) and graph indexing (F05) is at the specification stage.

## Timeline

| Week | Focus | Status |
|------|-------|--------|
| Week 1 | Defined project scope | ✅ Done |
| Week 2 | Feature Description and Documentation: UML use case diagram and specifications, learning notes | ✅ Done |
| Week 3 | Architecture, roadmap and UML/ER diagrams; Claude Code setup; foundation (F01): workspace, shared contracts, internal runner, MERN fixture and CI; F03 spec approved, F05 spec drafted | ✅ Done |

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

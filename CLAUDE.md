# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Repository state

ChangeScope ("AI powered code change impact analysis") is a semester software project in its **pre-implementation phase**. There is no source code, build system, package manifest or test suite yet, so there are no build/lint/test commands. The repository has only documentation:

- `documents/SRS00.md`: the Software Requirements Specification (v2.1). This is the authoritative source for scope, module boundaries, FR/NFR IDs, REST endpoints, CLI commands, pipelines, dependency rules and ML specs. Read the relevant section before designing or implementing anything.

When code is added, update this file with real commands and layout.

## Planned system (from the SRS)

ChangeScope indexes a single Git revision or compares two revisions of a **MERN application** (single repository, monorepos and partial stacks included). It finds the entities that changed, follows reverse dependencies across React, Node.js, Express, MongoDB access, HTML and CSS, recommends existing frontend and backend tests and estimates defect risk.

"MERN" describes the repositories *under analysis*, not ChangeScope's own stack. ChangeScope stores application data in PostgreSQL and graphs in Neo4j; it does not use MongoDB or Express itself.

Nine modules, with requirements FR-01 to FR-35. Use these IDs when you reference requirements. P0 is the core engine and ML development; P1 is the integrated product.

| Module | Area | FRs | Key tech |
|---|---|---|---|
| M01 | Auth & repo management | 01–04 | Better Auth, GitHub OAuth/App, PostgreSQL, Drizzle |
| M02 | Git ingestion | 05–08 | Native Git (simple-git if Node.js) |
| M03 | Syntax & semantic analysis | 09–13 | Tree-sitter (JavaScript, TypeScript, TSX, HTML, CSS grammars), TypeScript Compiler API |
| M04 | Dependency graph & explorer | 14–17 | Neo4j, in-memory graph, React Flow |
| M05 | Change detection & impact analysis | 18–22 | reverse multi-source BFS, symbol matching, content hashing |
| M06 | Frontend & backend test recommendation | 23–25 | test-to-source mapping (Jest, Vitest) |
| M07 | Machine learning | 26–30 | frozen GraphCodeBERT + XGBoost hybrid, PCA, SHAP, FastAPI (Python) |
| M08 | AI explanations | 31–32 | Google Gemini API (`google-genai` Python SDK) |
| M09 | Interface & orchestration | 33–35 | Commander.js CLI, Fastify, Redis/BullMQ, React/Vite/Tailwind |

The two core pipelines (SRS §3):
1. **Indexing:** resolve revision to SHA → discover files and packages → parse code, markup and styles → resolve references → link components, routes and data access → typed revision graph → in-memory index (local) or Neo4j (hosted). Works without a PR or code change.
2. **Change analysis:** compare base and head indexes with the Git diff → find dependents per revision → rank tests, compute structural and heuristic scores, check ML eligibility → assemble evidence and limitations → optional Gemini summary and scenarios → final report.

Planned CLI (SRS §2.2): `changescope init`, `changescope index --ref HEAD`, `changescope analyze --base main --head HEAD [--json]`. Local index and analyze must be able to run in memory, offline and without the hosted services.

## Constraints to respect in designs and code

**Analysis**
- Analysis is **static only**. Never execute the analyzed repository's code, scripts or tests, and never connect to its database (NFR-01, §3.3).
- Supported extensions: `.js`, `.ts`, `.jsx`, `.tsx`, `.html`, `.css`. Config files provide context only (AC-03).
- Dedicated framework support covers React components/hooks, Express routes/middleware, and static Mongoose or native MongoDB driver access (AC-02).
- Do not infer client/server/shared/test roles from a directory name alone (FR-06).

**Graph and impact (§3.3, FR-20)**
- Edges point from the consumer to what it uses; impact follows them in reverse. File containment is navigation only, and `TESTS` mappings feed recommendations separately.
- Every candidate link is **resolved**, **inferred** or **unresolved**, with source evidence. HTTP client-to-endpoint and unique literal class matches are inferred. A path with an inferred edge is inferred. Unresolved links are excluded from traversal but reported as limitations (NFR-06, FR-13).
- A shared name alone never establishes an edge. Do not pick an arbitrary target when a match is ambiguous.
- Traverse base and head graphs separately: seed deletions in base, additions in head, modifications in both. Never join path steps across revisions.

**ML and Gemini**
- Deterministic analysis must still work when ML or Gemini is unavailable, disabled or rate-limited (NFR-05). A missing result is a status, never a zero score.
- HTML/CSS-only changes and unvalidated categories return `UNSUPPORTED` for ML; inference failures return `UNAVAILABLE`. HTML and CSS stay out of the encoder (FR-27, FR-29).
- Training and inference share the same 25 feature definitions and preprocessing (NFR-08). Fit PCA on training data only and split chronologically (FR-28).
- Gemini only summarizes evidence and suggests scenarios. It never discovers dependencies, ranks tests or changes scores. Validate its response schema and evidence IDs, and keep its suggestions separate from existing tests.
- Never send source code, raw diffs, secrets or personal data to Gemini. It is off by default for private repositories (NFR-02). `GEMINI_API_KEY` stays server-side; the model comes from `GEMINI_MODEL`. Never switch to paid inference automatically.

**General**
- Record commit SHAs plus engine, feature-schema, ML model, Gemini model and prompt versions with results (NFR-04).
- Out of scope: RAG/vector databases, repository Q&A, LLM fine-tuning, autonomous agents, automated PR comments, webhooks, incremental graph indexing, working-tree analysis, advanced coverage integration (AC-09), test execution and browser automation (AC-05).

## Open decisions (SRS §8)

- **M02–M05 implementation language is undecided.** The TypeScript Compiler API needs Node.js, so a Python engine would need a Node.js bridge. Confirm with the user before writing engine code.
- Also open: dataset availability, exact feature formulas, risk thresholds and calibration, PCA dimensionality (64 is provisional), ML eligibility of client and mixed changes, and the free-tier Gemini model and its limits.

## Conventions

- Commit messages use a tag prefix: `[ADD] ...`, `[IMP] ...`.
- Development happens on personal branches (e.g. `raj-dev`). `main` is the PR target.

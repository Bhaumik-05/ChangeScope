# ChangeScope architecture

Approved on 22 December 2026. It implements [SRS 3.0](../SRS01.md). The SRS decides behaviour, and these documents decide structure. If they disagree, the SRS wins and the design is corrected.

| Document | Content |
| --- | --- |
| This file | High-level design, module boundaries, patterns, technology |
| [contracts.md](contracts.md) | Shared data, entity identity, communication |
| [pipeline.md](pipeline.md) | Indexing and change analysis |
| [data-design.md](data-design.md) | PostgreSQL, Redis and Neo4j |
| [quality.md](quality.md) | Errors, security, testing, performance |
| [modules/](modules/) | Low-level design of M01–M09 |
| [traceability.md](traceability.md) | Requirement → component → feature → check |
| [Decisions](../decisions/) | Why the design is as it is |

## High-level design

ChangeScope is a modular monolith around one library, plus one Python service. There are three processes to run besides the databases: API, worker and intelligence. More services would add deployment work without helping a three-person team.

```mermaid
flowchart TB
    WEB["Web dashboard<br/>React, React Flow"] --> API["API server<br/>Fastify, Better Auth<br/>M01, M09"]
    API --> GH["GitHub"]
    API -->|"job through Redis"| WK["Worker<br/>M09"]
    WK --> GH
    WK --> INT["Intelligence service<br/>Python, FastAPI<br/>M07, M08"]
    INT --> GEM["Gemini API<br/>public repositories only"]
    API --> ST[("PostgreSQL, Redis, Neo4j")]
    WK --> ST
    WK -->|"child process"| ENG
    RUN["Internal runner, later the CLI<br/>offline"] --> ENG["Analysis engine, TypeScript library<br/>M02 to M06 and the 25 features<br/>no network, database or queue"]
```

The worker is the only part that combines engine, ML and Gemini results. If either of the last two fails, the engine’s report is already complete.

### Module boundaries

| Module | Lives in | Owns | Must not |
| --- | --- | --- | --- |
| M01 Auth and repositories | API | Sign-in, GitHub App, access checks | Run an analysis |
| M02 Git ingestion | Engine | Revisions, snapshots, diffs, history metrics | Check out files or run hooks |
| M03 Syntax and semantics | Engine | Entities, dependencies, unresolved references | Execute project code or configuration |
| M04 Graph and explorer | Engine, web and API | Graph model and in-memory store. The Neo4j adapter stays outside the engine. | Traverse for impact in Neo4j |
| M05 Change and impact | Engine | Changed entities, impacts, evidence paths, scores | Join base and head paths |
| M06 Tests | Engine | Test discovery, mapping, ranking | Run tests |
| M07 Machine learning | Engine for features; Python for the rest | Dataset, model, prediction, SHAP | Compute features a second time in Python |
| M08 AI explanations | Python | Gemini request and validation | Change a measured result |
| M09 Interface and orchestration | API, worker, web, CLI | Jobs, reports, screens | Contain analysis rules |

Imports point one way: web, API, worker and CLI use the engine and the contracts. The engine uses only the contracts.

### Architectural patterns

| Pattern | Used for | Why |
| --- | --- | --- |
| Modular monolith | Whole Node.js side | One repository and one type system, with enforced import rules |
| Pipeline | Indexing and analysis | Each stage takes and returns plain data, so it can be tested alone |
| Ports and adapters, in one place | Graph storage | In memory for local use and Neo4j when hosted (FR-15) |
| Strategy | Dependency resolvers | JS/TS, styles, Express, HTTP and MongoDB rules are added one at a time |
| Contract first | Everything shared | The dashboard can be built on saved engine reports before the API exists |
| Queue and worker | Hosted analysis | Analysis takes seconds to minutes, too long for a web request (FR-34) |

**Left out on purpose:** microservices, event sourcing, CQRS, GraphQL, a plugin system and a dependency-injection framework. Nothing in the SRS needs them.

## Code layout

```text
packages/contracts/     Zod schemas and types, generated JSON Schema
packages/engine/src/    git/ parse/ resolve/ graph/ change/ impact/ tests/ score/ features/ pipelines/
apps/runner/            internal runner for tests and the ML dataset
apps/cli/  apps/api/  apps/web/    added by F21, F17 and F20
services/intelligence/  Python, added by F13
packages/fixtures-tools/ builds temporary Git repositories from fixtures
fixtures/               small projects with hand-written expected results
```

## Technology

The SRS stack works together, with four constraints that must be fixed in advance. No technology is added or replaced.

| Technology | Verdict | Constraint |
| --- | --- | --- |
| TypeScript Compiler API | Use version 6 | Version 7, now the npm default, no longer offers this API. Keep all compiler calls in one folder. |
| Tree-sitter | Use `web-tree-sitter` | The native grammar packages ask for conflicting versions and do not install together. The WebAssembly versions parsed all supported file types. |
| Git | Use the native Git command with bare clones | Simpler and safer than a wrapper for reading committed files in bulk. `simple-git` is optional in the SRS. |
| Neo4j Community Edition | Suitable | Allows one user database and no key constraints, so all revisions share a database and carry an index ID. Use a uniqueness constraint. |
| Redis | One instance for sessions and jobs | BullMQ requires the `noeviction` policy and recommends persistence ([docs](https://docs.bullmq.io/guide/going-to-production)). Sessions expire by themselves, so sharing is safe at this size. |
| BullMQ | Suitable | Long CPU work blocks lock renewal and makes jobs run twice ([docs](https://docs.bullmq.io/guide/workers/stalled-jobs)). Run the engine in a separate child process. |
| Better Auth | Suitable | With Redis as secondary storage, sessions are kept there instead of in PostgreSQL ([docs](https://better-auth.com/docs/concepts/session-management)). |
| GitHub OAuth and GitHub App | Register one GitHub App for both | Better Auth accepts a GitHub App for sign-in if it can read email addresses ([docs](https://better-auth.com/docs/authentication/github)). |
| GraphCodeBERT | Usable, with limits | It reads at most 512 tokens and was trained on six languages ([model card](https://huggingface.co/microsoft/graphcodebert-base)). Record every truncation, and test TypeScript separately. |
| Gemini free tier | Public repositories only | Google may use submitted content and warns against sending confidential data ([terms](https://ai.google.dev/gemini-api/terms)). |
| PostgreSQL, Drizzle, Fastify, React, Vite, React Flow, FastAPI, XGBoost | Suitable | Commit lockfiles for Node.js and Python |

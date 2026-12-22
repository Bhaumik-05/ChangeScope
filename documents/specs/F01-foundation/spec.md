# F01 — Foundation

**Status:** Draft
**Requirements:** NFR-07; groundwork for NFR-01, NFR-04, NFR-06 and NFR-10
**Depends on:** decision [0001](../../decisions/0001-engine-language-and-parsers.md), accepted
**Owner:** whole team

## Goal

Three developers can start F02, F03 and F05 at the same time, against shared types and shared test projects, with every pull request checked automatically.

## In scope

- pnpm workspace with `packages/contracts`, `packages/engine` and `apps/runner`
- Contract schemas and types for the domain class diagram, except the ML and AI types
- The MERN fixture from SRS §3.4 and a helper that turns a fixture into a temporary Git repository
- Root scripts `typecheck`, `lint`, `test` and `check` (all three together)
- GitHub Actions workflow that runs `pnpm check` on pull requests

## Out of scope

Any real analysis. `apps/cli`, `apps/api`, `apps/web`, `services/intelligence`, Docker, databases. Each arrives with the feature that needs it.

## Behaviour

- Contracts are Zod schemas, with TypeScript types derived from them. JSON output is validated against the same schemas.
- Names follow `documents/uml/class-diagram/README.md`: `RepositoryIndex`, `SourceFile`, `Entity`, `Dependency`, `UnresolvedReference`, `DependencyGraph`, `ChangedEntity`, `Impact`, `EvidencePath`, `TestRecommendation`, `AnalysisReport`.
- A `Dependency` is `resolved` or `inferred`. An unresolved reference is a separate type, so graph traversal cannot follow it (SRS §3.3).
- An entity `key` is `package|path|kind|qualifiedName`. Duplicates in one file get `#2`, `#3` in source order. The `id` is `<commit SHA>:<key>`, so entities from base and head can never be confused (FR-14, FR-20). A `|` or `%` inside a part is percent-encoded.
- One error type carries a stable `code` and a message (NFR-10).
- A fixture has `base/` and `head/` folders and an `expected.json`. The helper creates a temporary repository with one commit for each.
- The main fixture, `mern-orders`, has an Order schema and model, a `createOrder` handler, a `POST /api/orders` route, `placeOrder` in `api.ts`, `Checkout.tsx`, one HTML page, one stylesheet, and the tests `orders.test.ts` and `Checkout.test.tsx`. In head, `OrderSchema` gains a required field.

## Edge cases

| Case | Expected result |
| --- | --- |
| Tests run on Windows, macOS or Linux | Paths in contracts always use `/` |
| A developer has a global Git configuration, such as commit signing | The fixture helper ignores it |
| The same fixture is built twice | Identical commit SHAs |

## Acceptance criteria

- **AC1** Given a fresh clone, when `pnpm install && pnpm check` runs, then it exits 0.
- **AC2** Given the installed workspace, then `typescript` resolves to version 6 and a test parses one sample of each of the six file types with `web-tree-sitter`.
- **AC3** Given valid and invalid samples of each contract type, then the schemas accept and reject them.
- **AC4** Given a `Dependency` with status `unresolved`, then the schema rejects it.
- **AC5** Given `mern-orders`, when the helper builds it twice, then both repositories have the same two commit SHAs and contain all six file extensions.
- **AC6** Given a file in `packages/engine` that imports from `apps`, when `pnpm lint` runs, then it fails.
- **AC7** Given the same file, kind and name in two revisions, then the keys are equal and the IDs differ. Given two functions with the same name in one file, then their keys differ.
- **AC8** Given `mern-orders`, when `pnpm runner index <path> --ref HEAD` runs, then it prints valid JSON with the commit SHA, the engine version and a limitation saying that analysis is not implemented yet.
- **AC9** Given a pull request with a failing test, then the CI check fails.

## Open questions

None. The team accepted decision 0001. The entity key above follows FR-14, and the linter choice is in the plan.

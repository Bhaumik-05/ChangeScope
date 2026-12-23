# F01 — Foundation

**Status:** Building
Approved: spec, Bhaumik-05, 2026-12-23
Approved: plan, dhruvrajsinh9765, 2026-12-23
**Requirements:** NFR-07; groundwork for NFR-01, NFR-02, NFR-04, NFR-06 and NFR-10
**Depends on:** decision [0001](../../decisions/0001-engine-language-and-parsers.md), accepted
**Owner:** whole team

## Goal

Three developers can start F02, F03 and F05 at the same time, against shared types and shared test projects, with every pull request checked automatically.

## In scope

- pnpm workspace with `packages/contracts`, `packages/engine`, `packages/fixtures-tools` and `apps/runner`
- Contract schemas and types for the domain class diagram, except the ML and AI types
- The MERN fixture from SRS §3.4, its hand-written expected result, and a helper that turns a fixture into a temporary Git repository
- A runner `index` command that resolves a revision and prints an empty, valid index
- Root scripts `typecheck`, `lint`, `test` and `check` (all three together)
- GitHub Actions workflow that runs `pnpm check` on pull requests, on Linux and Windows

## Out of scope

- Any real analysis. No requirement of SRS §3.5 is met here; the feature that implements a row adds its test.
- `FeatureVector` (F12) and JSON Schema generation for Python (with the first Python code).
- `apps/cli`, `apps/api`, `apps/web`, `services/intelligence`, Docker, databases. Each arrives with the feature that needs it.

## Behaviour

### Contracts

- Contracts are Zod schemas, with TypeScript types derived from them. JSON output is validated against the same schemas. Object schemas reject unknown fields.
- Names follow `documents/uml/class-diagram/README.md`: `RepositoryIndex`, `SourceFile`, `Entity`, `Dependency`, `UnresolvedReference`, `ChangedEntity`, `Impact`, `EvidencePath`, `TestFile`, `TestMapping`, `TestRecommendation`, `AnalysisReport`. Fields follow `documents/architecture/contracts.md`.
- The graph is serialized as the entities and dependencies of `RepositoryIndex`. The `DependencyGraph` type and its queries arrive with F05.
- A value set that the class diagram lists (entity kind, layer, dependency type, resolution status, change kind) is a closed enum. Reason codes, change detail kinds and limitation codes are strings until the owning feature fixes them.
- A `Dependency` is `resolved` or `inferred`. An unresolved reference is a separate type, so graph traversal cannot follow it (SRS §3.3).
- A limitation has a `code`, a `message` and an optional path and range (NFR-06). `RepositoryIndex.diagnostics` is a list of limitations.
- Kind-specific entity details have a closed shape for each kind: HTTP method and path template for an endpoint, the model or collection name for data access, the selector for a style entity.
- One error type carries a stable `code` and a message (NFR-10).

### Identity and positions

- An entity `key` is `package|path|kind|qualifiedName` (FR-14). `package` is the folder of the nearest `package.json`, relative to the repository root, or `.` for the root and for files with no `package.json` above them. `path` is relative to the repository root and uses `/`.
- Duplicate keys in one file get `#2`, `#3` in source order. The first has no number. A `|`, `#` or `%` inside a part is percent-encoded, so a name such as `#total` cannot be read as a number.
- The `id` is `<commit SHA>:<key>`, so entities from base and head can never be confused (FR-14, FR-20).
- F01 fixes `qualifiedName` for the kinds in `mern-orders`. F03 fixes the others, such as methods, anonymous exports and inline handlers, so the fixture uses none of them.

| Kind | `qualifiedName` | Example |
| --- | --- | --- |
| file, document | File name | `api.ts`, `index.html` |
| package | Package folder | `client` |
| function, component, interface, type, variable | Declared name | `placeOrder`, `Checkout` |
| schema | Name of the variable it is bound to | `OrderSchema` |
| model | Literal model name | `Order` |
| endpoint | Method and full path | `POST /api/orders` |
| style rule, selector | Selector text | `.banner` |

- A range has a start and end line and column. Lines and columns start at 1. Columns count UTF-16 code units. The end column is the one after the last character. A byte order mark at the start of a file is not counted.

### Source text (NFR-02)

- The index types may hold two fragments copied from source: an entity's `signature` and an unresolved reference's `expression`. Each is at most 200 UTF-16 code units. A longer one is cut to 200, or to 199 where cutting at 200 would split a surrogate pair, and marked as truncated. A signature is the parameter names and types and the return type, without comments. It marks that a parameter has a default but does not hold the value. `contracts` has the function that builds a signature from parameter names, types and default expressions and the return type; it writes each default as `= …`. F03 extracts those parts from source and uses this function.
- No contract has a field for bodies, snippets or comments.
- `AnalysisReport`, and anything stored as a report, holds names, locations and hashes only. It has its own entity and unresolved-reference shapes without `signature`, `expression` or any other copied source. Its schema rejects those fields at any depth.

### Fixture

- A fixture has `base/` and `head/` folders and an `expected.json`. The helper creates a temporary repository with one commit for each, `head` on top of `base`. Author, dates, file modes and line endings are fixed.
- The main fixture, `mern-orders`, has a client and a server package, each with a `package.json`. It has an Order schema and model, a `createOrder` handler, a `POST /api/orders` route, `placeOrder` in `api.ts`, `Checkout.tsx`, one HTML page, one stylesheet, at least one `.js` and one `.jsx` file, and the tests `orders.test.ts` and `Checkout.test.tsx`. In head, `OrderSchema` gains a required field.
- It also has a decoy: a function named `placeOrder` in an unrelated package that nothing imports.
- `expected.json` is worked out by hand from SRS §3.3 and §3.4. It lists entity keys, dependencies (source, target, type, status), unresolved references, changed entities, impacts (entity, revision, distance, inferred) and the recommended test paths. Ranks are left to F09.

### Runner

- `pnpm --silent runner index <path> --ref <ref>` resolves the ref to a commit SHA and prints one `RepositoryIndex` as JSON on standard output, with empty lists and a limitation `NOT_IMPLEMENTED`. F02 replaces the revision reading.
- Git is called with an argument list, never through a shell. A ref that starts with a dash is refused. Nothing is checked out or executed (NFR-01).
- The output has no timestamp and no absolute path (NFR-04).
- Exit codes are those of SRS §2.2: 0 success, 1 failure, 2 invalid arguments. A failure prints an error code and a message on standard error, with no stack trace or absolute path, and nothing on standard output. Git's own error text is not passed through.

## Edge cases

| Case | Expected result |
| --- | --- |
| Paths on Windows | Contracts use `/` |
| A developer has a global Git configuration, such as commit signing or `core.autocrlf` | The fixture helper ignores it |
| The same fixture is built twice | Identical commit SHAs |
| The path does not exist or is not a Git repository | Exit 1, `NOT_A_REPOSITORY` |
| The ref does not exist, the repository has no commit, or the ref starts with a dash | Exit 1, `INVALID_REVISION` |
| The path or `--ref` is missing, or the command is unknown | Exit 2, `INVALID_ARGUMENTS` |
| Git is not installed or not on the `PATH` | Exit 1, `GIT_NOT_FOUND` |
| Any other unexpected error | Exit 1, `INTERNAL_ERROR` |
| The path is a subfolder of a Git repository | Accepted: the runner indexes the whole repository that contains it, not only the subfolder. Exit 0 with that repository's commit. This is not `NOT_A_REPOSITORY`. |
| A committed tree has no supported file | Exit 0, the same empty index with its limitation |
| macOS | Not tested in CI. Anyone with a Mac runs `pnpm check` once before F01 ships. |

## Acceptance criteria

- **AC1** Given a fresh clone, when `pnpm install && pnpm check` runs with no database, queue or Python service, then it exits 0.
- **AC2** Given the installed workspace, then `typescript` resolves to version 6 and a test parses one sample of each of the six file types with `web-tree-sitter`.
- **AC3** Given valid and invalid samples of each contract type, including one with an unknown field, then the schemas accept and reject them.
- **AC4** Given a `Dependency` with status `unresolved`, then the schema rejects it.
- **AC5** Given `mern-orders`, when the helper builds it twice, and on both Linux and Windows, then the two commit SHAs equal the values written in the test, and the tree contains all six file extensions. This also holds when the developer's global Git configuration sets `commit.gpgsign=true` and `core.autocrlf=true`.
- **AC6** Given a file in `packages/engine/src` that imports from `apps` or from a workspace package other than `contracts`, or a file in `packages/contracts/src` that imports from `engine` or `apps`, when `pnpm lint` runs, then it fails.
- **AC7** Given the same package, file, kind and name in two revisions, then the keys are equal and the IDs differ. Given three functions with the same name in one file, then in source order their keys end with no number, `#2` and `#3`. Given a part containing `|`, `#` or `%`, then it is encoded. Given files in a nested package and in no package, then `package` is the nested folder and `.`.
- **AC8** Given `mern-orders`, when `pnpm --silent runner index <path> --ref HEAD` runs, then it exits 0 and prints JSON that the `RepositoryIndex` schema accepts, with the commit SHA, the engine version, empty lists except `diagnostics`, which holds a `NOT_IMPLEMENTED` limitation.
- **AC9** Given a pull request with a failing test, then the CI check fails on Linux and on Windows.
- **AC10** (NFR-02) Given a valid `AnalysisReport` that holds at least one of every nested object type, when a `signature`, an `expression`, a body, a snippet or a comment field is added to any object in it, including an entity, an unresolved reference and an evidence step, then the schema rejects it.
- **AC11** (NFR-02) Given an index entity `signature` or unresolved `expression` of 200 code units, then the schema accepts it. At 201 it rejects it, and the shortening function returns 200 code units marked as truncated. Given a surrogate pair across units 200 and 201, then it returns 199.
- **AC12** (NFR-10) Given each failing row of the edge-case table, when `pnpm --silent runner` runs, then it returns that exit code and error code, prints no stack trace or absolute path and prints nothing on standard output.
- **AC13** (NFR-04) Given the same repository and ref, when the runner runs twice from different folders holding copies of it, then the two outputs are byte-identical.
- **AC14** Given a line containing a character outside the Basic Multilingual Plane, a file with a byte order mark and a file with CRLF line endings, then ranges made by the position function follow the rules above. Given a line or column of 0, then the schema rejects it.
- **AC15** Given `mern-orders/expected.json`, then its schema accepts it, every key names a file or package folder that exists in that revision of the fixture, every dependency, changed entity and impact names a listed entity, `OrderSchema` is among the changed entities, impacts are listed for both base and head, it holds the SRS §3.4 path from `OrderSchema` to `Checkout` at distances 1 to 5 with `placeOrder` and `Checkout` inferred, it lists `orders.test.ts` and `Checkout.test.tsx`, and no dependency or impact touches the decoy.
- **AC16** (NFR-01) Given a `--ref` containing shell metacharacters, such as `HEAD; echo x > marker`, when the runner runs, then it returns `INVALID_REVISION`, no file is created and the target repository is unchanged.
- **AC17** (NFR-02) Given a parameter `key: string` with the string default `'abc123'`, when the index signature is built, then it contains `key: string = …`, which marks that a default exists, and does not contain `abc123`.

## Open questions

None is BLOCKING.

- Not blocking: the 200 code unit limit is a starting value chosen in this spec. F03 may need to change it, through a contracts pull request.

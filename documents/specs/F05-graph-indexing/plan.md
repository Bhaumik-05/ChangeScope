# F05 — Plan

## Approach

Everything in Part A is pure functions over plain objects, so it runs on the hand-written `expected.json` with no Git and no parser. The path is built first and widened after: stage types and `assembleIndex` on valid data, then the bad-input rules, then the graph, then the walk, then the store, then `runIndexing` that ties them together.

- **Stage types** are engine-internal, in `packages/engine/src/pipelines/stages.ts` (open question 3). They are `SnapshotResult`, `ParseResult`, `ResolverOutput`, `Resolver` and `Stages`. F05 passes the parser's internal records through as `unknown` and never reads them.
- **`assembleIndex`** is in `pipelines/assemble-index.ts`. It validates and sorts first, then drops, then merges, then runs `RepositoryIndexSchema` last. Sorting uses `<` on strings, which compares UTF-16 code units, never `localeCompare`.
- **`DependencyGraph`** is in `graph/`. It is built once from an index: a `Map` from `id` to node, and an outgoing and an incoming `Map` from `id` to a sorted edge array. Lookups by key, path, package and layer are maps built in the same pass. The graph is frozen after construction. Each walk is a BFS that takes one level at a time in `id` order, so a cut is the same every time.
- **Store and suite.** The store interface is async ([ADR 0003](../../decisions/0003-graph-store-interface.md)). The conformance suite is a framework-free function exported from `@cs/engine/testing`.
- **Test helper** `packages/engine/test/helpers/from-expected.ts` turns one revision of `expected.json` into stage results exactly as the spec says. It reads only `expected.json`, never engine output.

Rejected: putting `assembleIndex` in `graph/`. AC15 says `graph/` may not import a `node:` module, a network or database package, `apps`, or any engine folder other than itself (the contracts are allowed), and assembly needs stage types from `pipelines/`. Also rejected: a single `Map<string, Edge[]>` for both directions, because it would make "separate lists" a convention instead of a structure.

## Tools

Tried on 25 December 2026 in a throwaway folder outside the repository, on Windows with Biome 2.6, `tsc` 6 and Node 24.12.

| Need | Choice | Result of the experiment |
| --- | --- | --- |
| AC15 import guard | A second Biome override for `packages/engine/src/graph/**` | **It replaces the engine-wide `noRestrictedImports` options, it does not merge with them.** The graph override must repeat the `@cs/**` and `apps` patterns. With patterns for `node:*`, `../**`, `@cs/**` with `!@cs/contracts`, and a list of network and database packages, all forbidden files were caught and `./x.ts` and `@cs/contracts` passed. Files elsewhere in the engine kept the old rule. |
| `import('...')` types | A second `.grit` plugin for `graph/` | The existing plugin only covers `@cs`, `apps` and `fixtures-tools`. The scan test also reads import specifiers and catches `import('node:fs')`. Not tried in Biome. |
| `@cs/engine/testing` | `exports` map with `"."` and `"./testing"` | `tsc` with `nodenext` resolves it. Node's own type stripping refuses `.ts` under `node_modules`, but the workspace uses Vitest and tsx on symlinked packages, as F01 does. |
| Hand-worked numbers | A script over `expected.json` | Base and head: 30 entities, 26 edges, no dangling, duplicate or self edge, no unresolved reference. Incoming walk from `OrderSchema` gives the nine nodes and distances of AC11. Server-only walk gives four nodes. `Checkout` has the edges AC1 lists. AC1, AC11 and AC12 hold. |

## Files

| Path | Change |
| --- | --- |
| `packages/engine/src/pipelines/stages.ts` | Stage types, error and limitation code names |
| `packages/engine/src/pipelines/assemble-index.ts` | `assembleIndex` |
| `packages/engine/src/pipelines/run-indexing.ts` | `runIndexing(stages, request)` |
| `packages/engine/src/graph/graph.ts`, `build-graph.ts` | `DependencyGraph`, `buildGraph`, lookups |
| `packages/engine/src/graph/neighbours.ts` | `neighbours`, options, limits |
| `packages/engine/src/graph/store.ts`, `memory-store.ts` | `GraphStore`, in-memory store |
| `packages/engine/src/testing/index.ts`, `store-conformance.ts` | `runStoreConformance`, exported as `@cs/engine/testing` |
| `packages/engine/src/index.ts` | Export `assembleIndex`, `runIndexing`, `buildGraph`, `neighbours`, `createMemoryStore` and their types. `indexRepository` is left as it is. |
| `packages/engine/package.json` | `exports` map with `./testing`; dev dependency on `@cs/fixtures-tools` for the `expected.json` schema |
| `biome.json`, `biome/no-forbidden-import-type-graph.grit` | Override and plugin for `graph/` |
| `packages/engine/test/` | `assemble-index.test.ts`, `graph-imports.test.ts`, `build-graph.test.ts`, `neighbours.test.ts`, `store.test.ts`, `run-indexing.test.ts`, `helpers/from-expected.ts` |
| `CLAUDE.md` | Layout table rows for the new engine folders (T8) |

## Contract changes

None. The graph, stage and store types are engine-internal (spec, "Out of scope"). If a task finds it needs one, stop and make it its own pull request first.

## Tasks

Each task is one commit and leaves `pnpm check` passing. Branch `bhaumik/F05-graph-indexing`. After T1 something runs end to end on hand-written data; T5 adds the walk and T7 joins everything. T1 to T8 are Part A and merge on their own. T9 to T11 start only when F02 and F03 are Shipped and F04 is merged into main.

- [x] **T1** Stage types and the test helper `from-expected.ts` (base and head, fixed test SHAs, derived layers, `fixture` rule). `assembleIndex` for valid input: files, entities and dependencies sorted as the spec says, unresolved references, external call count as a sum, diagnostics as a deduplicated sorted union, schema check at the end. Test: `packages/engine/test/assemble-index.test.ts` — assembling base gives 30 entity keys and 26 rows equal to `expected.json`, passes the schema, and shuffled input lists give byte-identical JSON. Covers: AC5 (index part)
- [x] **T2** The bad-input rules of `assembleIndex`: `INVALID_STAGE_OUTPUT` for a duplicate id, an id that is not `<SHA>:<key>` and a schema failure, with no absolute path in the message; `DANGLING_DEPENDENCY` for an unknown source or target, including another revision's SHA, and for an unresolved reference with an unknown source; merge of duplicate dependencies (weaker status, evidence union, first rule); self dependency and two-entity cycle kept. Test: `packages/engine/test/assemble-index.test.ts` (new cases). Covers: AC7, AC8, AC3 (the dropped edge)
- [x] **T3** Import guard: Biome override and `.grit` plugin for `packages/engine/src/graph/**`, repeating the engine-wide patterns; a scan test that reads the import specifiers of the files in `graph/`. The Biome part runs temporary bad files, as `lint-rule.test.ts` does. Test: `packages/engine/test/graph-imports.test.ts`. Covers: AC15
- [x] **T4** `buildGraph` and `DependencyGraph`: nodes, separate incoming and outgoing lists sorted by type then other end's `id`, lookups by id, key, path, package and layer, commit SHA and engine version, the index kept for `files`, `unresolvedReferences`, `diagnostics`, `externalCallCount`. Immutable. Test: `packages/engine/test/build-graph.test.ts` — base and head have 30 nodes and 26 edges; `Checkout` edges; no edge from `api.ts` `placeOrder` to `Checkout`; every edge in exactly one outgoing and one incoming list; `REQUESTS` is `inferred`; the decoy `placeOrder` has empty lists; a hand-built deleted-caller pair; an index with an unresolved reference with two candidates gives no edge to either; `buildGraph` of an empty index is valid. Covers: AC1, AC2, AC3, AC4 (node), AC6 (graph part)
- [x] **T5** `neighbours`: direction, `maxDepth`, `maxNodes`, layer set, configurable `limits` with `limitsApplied`, `truncated` reasons, level-by-level `id`-order cut, filter that removes and does not walk through, `ENTITY_NOT_FOUND`. Test: `packages/engine/test/neighbours.test.ts` — the nine nodes and distances from `OrderSchema` at depth 10; depth 3; `maxNodes` 2; both cuts; 50 and 5,000 lowered and listed but not truncated; `limits` depth 2; server filter; start entity of another layer kept; unknown id; cycle visits each node once; decoy unreachable both ways; shuffled input gives identical results. Covers: AC3 (no query returns a node of the other revision), AC4 (no reach), AC5 (neighbours), AC6 (no query returns it), AC11, AC12
- [x] **T6** `GraphStore`, the in-memory store, `runStoreConformance` and the `./testing` export. [ADR 0003](../../decisions/0003-graph-store-interface.md) already exists; set its status to Accepted if the team agrees, and change nothing else in it. Test: `packages/engine/test/store.test.ts` — base and head put and read by SHA, replace one, remove one, unknown SHA gives `GRAPH_NOT_FOUND`, two stores independent, an unresolved reference read back through the store; the suite passes the in-memory store and fails a store whose `incoming` returns outgoing edges and one whose `put` mutates the other graph. Covers: AC6 (store part), AC9, AC10
- [x] **T7** `runIndexing(stages, request)` with injected fakes built from the helper. Records call order; each resolver receives the earlier outputs; a `ChangeScopeError` from any stage stops the run unchanged and returns no index; stage limitations do not stop it; `indexRepository` unchanged. Test: `packages/engine/test/run-indexing.test.ts` — order snapshot, parse, each resolver, assemble; keys and 26 rows equal `expected.json`; unresolved list empty; a file text with a unique marker never appears in the serialized index; `PARSE_ERROR` and `INLINE_CODE_NOT_ANALYZED` land in sorted `diagnostics`; no files at all gives a valid empty index; the F01 runner tests still pass. Covers: AC13, AC14
- [x] **T8** Add the new engine folders to the layout table in `CLAUDE.md` and mark the Part A commands. Test: `pnpm check` on a clean checkout. Covers: none (documentation)
- [x] **T9** (needs F02 and F03 Shipped and F04 merged into main) Default stages call F02, F03 and the F04 resolver; `indexRepository` returns the real index with no `NOT_IMPLEMENTED`; update `apps/runner/test/index.test.ts` and `mern-orders.test.ts`. Re-read the F02 to F04 specs first and change the stage types if they differ. Test: `apps/runner/test/mern-orders.test.ts` — the key and row difference from `expected.json` is exactly the table in the spec. Covers: AC16
- [x] **T10** One commit with all six extensions, indexed alone. Test: `apps/runner/test/six-extensions.test.ts`. Covers: AC17
- [x] **T11** Same repository twice from two folders gives identical bytes; a syntax error in one file gives `PARSE_ERROR` and the graph of the rest. Test: `apps/runner/test/determinism.test.ts`. Covers: AC18

Coverage: AC1 T4; AC2 T4; AC3 T2, T4, T5; AC4 T4, T5; AC5 T1, T5; AC6 T4, T5, T6; AC7 T2; AC8 T2; AC9 T6; AC10 T6; AC11 T5; AC12 T5; AC13 T7; AC14 T7; AC15 T3; AC16 T9; AC17 T10; AC18 T11.

## Notes on testing

- **AC10:** the wrong store is written inside the test. The suite returns failures instead of throwing, so the test asserts the list is not empty.
- **AC15:** Biome catches static imports and re-exports; the scan test catches `import()` and `require` forms. Neither follows transitive imports, as the spec says.
- **AC16 to AC18** are real-repository tests and cannot be run until T9. Their tasks stay unchecked.

## Riskiest assumption

That F02, F04 and later resolvers will fit the stage types written here. F02 and F04 have no spec, so T1 guesses their output shape from `pipeline.md` and the F03 spec. If they differ, only `pipelines/stages.ts` and the test helper change, and the graph, walk and store are unaffected. T9 starts by re-reading those specs for this reason.

Second risk, smaller: that the Biome `graph/` override stays in step with the engine-wide one. The experiment showed it replaces the options, so a pattern added to the engine rule later does not reach `graph/`. T3's test lists every forbidden import from both rules, so a missing one fails.

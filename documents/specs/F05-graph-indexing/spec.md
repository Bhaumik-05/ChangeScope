# F05 — Graph, in-memory store and indexing

**Status:** Shipped <!-- Draft → Approved → Planned → Building → Verified → Shipped -->
Approved: spec, dhruvrajsinh9765, 2026-12-25
Approved: plan, dhruvrajsinh9765, 2026-12-25
Approved: spec, Raj Mevawala, 2026-12-27
Amended: a resolver can replace what earlier stages gave, and the MongoDB rows of Part B, as the approved F11 spec says, Raj Mevawala, 2027-01-02
**Requirements:** FR-14, FR-15 (in-memory part), FR-16; groundwork for FR-17 and NFR-03
**Depends on:** F01 (Verified). Part A needs nothing else. Part B needs F02 and F03 Shipped and F04 merged into main (PR #38; its status is still Building).
**Owner:** Bhaumik

## Goal

Given the stage results for one revision, the engine assembles one valid `RepositoryIndex`, builds an in-memory directed graph from it with separate incoming and outgoing lists, keeps graphs per revision, and answers bounded neighbour queries. It is built first on hand-written data from `fixtures/mern-orders/expected.json`. Wiring to real Git, parsing and resolution is a later step (Part B) that starts when F02–F04 have landed.

## Two parts

| Part | When | Input | Acceptance criteria |
| --- | --- | --- | --- |
| **A** | Week 4, now | Stage results supplied by the test: hand-written, or fakes | AC1–AC15 |
| **B** | Week 5, after F02 and F03 are Shipped and F04 is merged | Real Git, parser and resolvers | AC16–AC18 |

Part A is merged on its own. F05 cannot be Verified or Shipped until Part B is done. Until then `indexRepository` and the runner behave as F01 left them (empty index, `NOT_IMPLEMENTED`), so F01 AC8 and AC13 and the two runner tests that assert the empty index keep passing.

Part B supersedes F01 AC8 and those tests (`apps/runner/test/index.test.ts`, `apps/runner/test/mern-orders.test.ts`): the Part B pull request updates them to AC16. F05's Part B does not wait for F10 and F11. The full-equality check with `expected.json` is added to the acceptance criteria of F10 and F11 when they ship; AC16 states the difference until then. This fits G1, which asks only that the runner lists entities, links and unresolved references.

## In scope

- **Part A**
  - The assumed interfaces of F02, F03 and F04 (below), as engine-internal types
  - Assembly of a `RepositoryIndex` from stage results, with checks and sorting (FR-14, FR-16)
  - `DependencyGraph`: nodes, incoming and outgoing edge lists, lookups (FR-14)
  - `GraphStore` interface and its in-memory version, and a reusable conformance suite for other stores (FR-15)
  - Bounded neighbour queries with depth, node and layer limits (NFR-03, groundwork for FR-17)
  - The indexing function that runs the stages in order, with the stages passed in (FR-16)
  - A test helper that turns the hand-written `expected.json` into stage results
- **Part B**
  - Default stages wired to F02, F03 and F04; `indexRepository` returns the real index; the runner prints it (FR-16)
  - The same checks against the real `mern-orders` repository

## Out of scope

- Git, file classification, parsing, entity extraction, link resolution (F02, F03, F04, F10, F11)
- Neo4j, PostgreSQL, hosted persistence, retention (NFR-09) and the explorer screen (F17, F19)
- Indexing status and progress (BUILDING, READY, FAILED). That belongs to the job and `repository_index` row of F17. F05 returns the index or fails.
- Impact traversal, evidence paths, status propagation along a path and the rule that skips edges from test files (F07). F05 only provides the incoming and outgoing lists that F07 follows.
- Change detection (F06), cycle detection for scoring (F08)
- JSON shapes for graph responses over an API (F17, F19)
- Any change to `packages/contracts`. The graph types are engine-internal, not serialized. If F05 needs a contract change, it goes in its own pull request.

## Behaviour

### What F05 expects from other features

These are the interfaces F05 is written against. They are engine-internal and not contracts. F02 and F04 must match them when their specs are written, or change this section through a revision of this spec.

| From | F05 expects | Source |
| --- | --- | --- |
| F02 | One **snapshot result** for a revision: the commit SHA; every file of the tree as a `SourceFile`, skipped ones with `skipReason`; for each parsable file its path, package, layer, file type and text; the package folders with their layers, as `{ folder, layer }`; `configFiles`, the path and text of each configuration file the resolvers read; a list of `Limitation`. | M02, F03 spec "Input and output" |
| F02 | F05 sees one snapshot result. F02 may build it from its `SnapshotReader` and `FileClassifier`. The `layer` of each file and package is supplied by F02. How F02 turns a role into a layer is defined in the F02 spec (open question 7). | M02 |
| F02 | A tree with no supported file is reported as a limitation, not an error. | F01 edge cases |
| F03 | A **parse result**, which is F03's `ParsedSources`: `entities` for all files and packages (kinds as in the F03 spec), `limitations`, and `files`, the records of each parsed file (`path`, `grammar`, `imports`, `exports`, `names`, `references`). `ParseResult` is this type, so resolvers can read the records. F05 passes it on whole and itself reads only `entities` and `limitations`. | F03 spec |
| F03 | Every `Entity` already has `id = <SHA>:<key>`, a unique key (duplicates numbered `#2`), a layer, a range and a hash. | F01, F03 spec |
| F04 and later resolvers | A **resolver** is a function of (snapshot result, parse result, outputs of earlier resolvers) that returns `Dependency[]`, `UnresolvedReference[]`, an external call count and `Limitation[]`. The order is fixed by `pipeline.md`: JS/TS (F04), styles (F10), Express, HTTP clients, MongoDB (F11). | `pipeline.md` |
| F04 and later | A dependency has status `resolved` or `inferred`, a rule and at least one evidence range. An uncertain match is an `UnresolvedReference` with its candidates. Resolvers never create a link from a shared name alone. | SRS §3.3, FR-13 |
| F04 and later | Source and target of a dependency are entity IDs of the same revision. | FR-14 |

F05 does not check the truth of a link. It checks only that the pieces fit together (below). F05 does not enforce that evidence is non-empty, because the hand-written `expected.json` has no ranges; each resolver's own acceptance criteria own that.

### Assembling the index (FR-14, FR-16)

`assembleIndex` takes the snapshot result, the parse result and the resolver outputs and returns a `RepositoryIndex`.

1. `files` come from the snapshot result, sorted by `path`.
2. `entities` come from the parse result and any resolver that adds entities. Every entity must have an `id` equal to `<commit SHA>:<key>` for this revision, and no two entities may share an `id`. A violation is a failure with code `INVALID_STAGE_OUTPUT` and no index (a stage bug makes the graph ambiguous, so F05 does not guess). The rule behind the difference with item 3: a bad entity makes every edge ambiguous and is fatal; a bad edge cannot be traversed, so it is dropped and reported.
3. A dependency whose `sourceId` or `targetId` is not an entity of this index is dropped and reported with a `DANGLING_DEPENDENCY` limitation holding no source text. This includes any ID that belongs to another revision, so steps are never joined across base and head (SRS §3.5). An unresolved reference whose `sourceId` is unknown is dropped and reported in the same way.
4. Two dependencies with the same source, target and type are merged into one: evidence is the union, sorted; the status is `inferred` if either is, and `resolved` only if both are; the rule is the first in sort order. See open question 1.
5. A dependency from an entity to itself is kept. Cycles are allowed.
6. `externalCallCount` is the sum of the resolvers' counts. External references are counted, never listed as unresolved (FR-13).
7. `diagnostics` is the union of all stage limitations and the ones F05 adds, without duplicates.
8. The result is checked with `RepositoryIndexSchema` before it is returned. A failure is `INVALID_STAGE_OUTPUT`.

Error and limitation codes introduced here: `INVALID_STAGE_OUTPUT`, `ENTITY_NOT_FOUND` and `GRAPH_NOT_FOUND` (errors, stable code and a message without paths, NFR-10) and `DANGLING_DEPENDENCY` (limitation). Messages name the cause but hold no source text.

Sort order, so that the same input always gives byte-identical JSON (NFR-04). Strings are compared by UTF-16 code unit, never by locale. Two limitations are duplicates when all four fields (`code`, `message`, `path`, `range`) are equal. Entities by `id`; dependencies by `sourceId`, `type`, `targetId`; unresolved references by `sourceId`, then range start, then expression; evidence by range start; limitations by `path` (none first), range start, `code`, `message`. Nothing in the result depends on the order of the input lists, the time or the machine.

The index holds no source text beyond the two fragments the schema allows (NFR-02).

### The graph (FR-14)

`buildGraph(index)` returns an immutable `DependencyGraph` for one revision.

- **Nodes:** one for each entity, by `id`. Each node exposes the entity.
- **Edges:** one for each dependency, from consumer to what it uses (SRS §3.3). An edge exposes type, status, rule and evidence. Edges are only `resolved` or `inferred`; an unresolved reference is never an edge and is never returned by a traversal.
- **Incoming and outgoing lists are separate** and both are built once. Each is sorted by edge type, then the other end's `id`. Looking up either list for an entity costs no scan of all edges.
- **Lookups:** by `id`; by `key` within this revision; entities of a file by `path`; of a package; and of a layer. Containment (which entities lie in which file) is navigation only and creates no edge.
- The graph keeps a reference to the index it was built from, so `files`, `unresolvedReferences`, `diagnostics` and `externalCallCount` are available from the graph and from the store (FR-16, NFR-06).
- The graph records its commit SHA and engine version. Keys are the same across revisions and IDs differ, so two graphs of the same repository never share a node.
- No access to Git, the file system, the network or a database.

### Neighbour queries (NFR-03, groundwork for FR-17)

`neighbours(graph, id, options)` is a breadth-first walk from one entity.

- `direction`: `incoming`, `outgoing` or `both`. `incoming` follows edges against their arrows.
- Options: `maxDepth`, `maxNodes`, an optional set of layers, and `limits`. Defaults are depth 1 and 300 nodes. `limits` is configurable and defaults to depth 10 and 300 nodes (SRS §5.1, NFR-03). A request above a limit is lowered to it, and the result lists what was lowered in `limitsApplied` (`DEPTH`, `NODES`), so no limit is applied silently.
- `maxDepth` counts distances: depth 3 returns distances 0 to 3. `maxNodes` counts every returned node, including the start entity.
- The start entity is returned at distance 0 and is never removed by the layer filter. An unknown `id` fails with `ENTITY_NOT_FOUND`.
- The result holds the nodes with their distance, every edge whose two ends are both returned (in edge sort order), `limitsApplied`, and `truncated`: a sorted list of reasons (`DEPTH`, `NODES`), empty when nothing was left out. Both reasons are listed when both limits cut. A node that exists only beyond the layer filter does not count as left out. A request that was only lowered but lost nothing is not truncated.
- Within one distance, nodes are taken in `id` order, so a cut is the same every time.
- A layer filter removes a node and does not walk through it.
- This is a plain walk. It does not skip edges from test files, does not propagate `inferred` along a path and does not collapse paths; F07 does that on top of the incoming lists.

### Graph store (FR-15)

`GraphStore` is an interface: `put(graph)`, `get(commitSha)`, `has(commitSha)`, `remove(commitSha)`.

- One store holds the graphs of one repository. The association with a repository identifier (FR-15) is made by the hosted layer, which keeps one store per repository (F17). The store holds one graph per commit SHA. The graph records its engine version, but the store does not key on it: the hosted layer (F17) handles engine versions, for example by keeping a graph of another version in another store or removing it before `put`. `put` of a SHA already held replaces its graph whatever the engine version.
- The in-memory store holds finished graphs only. `put` takes a `DependencyGraph`, which exists only when the build succeeded, so a half-built graph is never visible.
- `put` of a SHA that is held replaces it in one step.
- `get` of an unknown SHA fails with `GRAPH_NOT_FOUND`.
- Two graphs, such as base and head, coexist and are independent.
- A **conformance suite** is exported from a separate `testing` entry point of the engine package, not from the main one, so F17 can import it. (The plan fixes the exact path.) Given a factory that makes a store, it runs the same fixture queries and compares the results with expected values. The in-memory store passes it. F17's Neo4j store must pass the same suite (M04 "both versions must return the same neighbours").

### Indexing function (FR-16)

`runIndexing(stages, request)` runs: snapshot → parse → resolvers in their fixed order, each given the earlier outputs → `assembleIndex`. The snapshot stage may return its result or a promise of it, and the parse stage returns a promise, because reading from Git, loading the grammars and `parseSources` are asynchronous; `runIndexing` awaits both and returns a promise of the index. The stages are passed in, so the function is tested without Git or a parser. The request is a repository and a ref (or commit SHA) only. It needs no pull request, branch or second revision.

- A stage that fails with a `ChangeScopeError` stops the run with that error unchanged. No partial index is returned.
- A limitation from a stage never stops the run (SRS §3.7).
- Part A leaves `indexRepository(path, ref)` as it is.

### Test helper for hand-written data

`expected.json` lists entity keys and dependencies as `source, target, type, status` only. A test helper in the engine tests turns one revision of it into stage results:

- `id` is `<SHA>:<key>` with two fixed 40-character test SHAs, one for base and one for head. They are not real commits.
- `package`, `path`, `kind` and the `qualifiedName` come from splitting the key (parts are percent-decoded). `name` is the last part of the `qualifiedName` after the final `.` or space-free segment; for files and documents it is the file name; for an endpoint it is the `qualifiedName`.
- `details` as the schema requires: `endpoint` gets the method and path template taken from `POST /api/orders`; `model` gets its name; `selector` gets its selector text.
- One `SourceFile` for every entity of kind `file` or `document` (a `document` is an HTML file such as `index.html`): `fileType` from the extension, `role` `unclassified`, `roleEvidence` empty, `contentHash` made from the path.
- Placeholder range `1:1–1:1`, a placeholder hash made from the key, `exported: false`, and `complexity` and `signature` left out.
- `layer` is derived in the helper: a path with a `test` folder is `test`, otherwise the package `client` is `client`, and `server` and `warehouse` are `server`. This is a test assumption, not engine behaviour.
- `rule` is `fixture` and `evidence` is empty.
- The helper never reads engine output. The expected values stay hand-written (CLAUDE.md).

### Part B — real data

When F02 and F03 are Shipped and F04 is merged into main:

- The default stages call F02 (snapshot), F03 (parse) and the F04 resolver. `indexRepository(path, ref)` returns a promise of the real index, the runner awaits it, and the `NOT_IMPLEMENTED` limitation is gone. F10 and F11 resolvers are added to the list by their features.
- The default parse stage calls `parseSources` with the snapshot's `commitSha`, `packages`, and `parsable` as its `files`.
- An **F04 adapter** turns `ResolverInput` into F04's input: `commitSha`, `files`, `parsable`, `packages`, `configFiles` as `configs`, and the parse result as `parsed`. It loads the F04 resolver with `import()` when an index is run, before the resolvers start, so `Resolver` stays synchronous. Nothing imports `resolve/` statically from the engine's main entry point, so starting the runner does not load the TypeScript compiler.
- Until F10 and F11 ship, the result differs from `expected.json` by the rows below: rows that those features own are missing, and some F04 links are extra. They are not hidden: AC16 states the exact difference.
- The runner prints the index, as before.

| Rows of `expected.json` | Owner |
| --- | --- |
| `IMPORTS`, `CALLS`, `REFERENCES` between `.ts`, `.tsx`, `.js`, `.jsx` entities | F04 |
| `LOADS_SCRIPT`, `LOADS_STYLE`, `USES_STYLE` | F10 |
| `schema` and `model` entities; `WRITES`, `USES_SCHEMA` | F11, built: these rows are equal |
| `endpoint` entities; `REQUESTS`, `HANDLED_BY` | F11, still missing |
| Until F11 ships, one extra row: `server/src/routes/orders.ts` file `REFERENCES` `createOrder`, because F04 sees the handler passed as a value | F11 removes it; `HANDLED_BY` from the endpoint replaces it |

## Edge cases

| Case | Expected result |
| --- | --- |
| Empty entity and dependency lists | A valid empty graph; queries on any ID fail with `ENTITY_NOT_FOUND` |
| Dependency to an ID that is not an entity | Dropped, `DANGLING_DEPENDENCY` limitation, the rest unaffected |
| Dependency whose target ID carries the other revision's SHA | Dropped as above |
| Two entities with the same `id`, or an `id` that is not `<SHA>:<key>` | Failure `INVALID_STAGE_OUTPUT`, no index |
| Same dependency reported twice | One edge, evidence merged, the weaker status |
| Two dependencies of different type between the same two entities | Two edges |
| Unresolved reference with several candidates | Stays an unresolved reference with its candidates; no edge to any candidate |
| Entity with no edges (such as the decoy `placeOrder` in `warehouse`) | A node with empty incoming and outgoing lists |
| Self dependency, or a cycle of two entities | Kept; a walk visits each node once and ends |
| Request for depth 50 or 5,000 nodes | Lowered to 10 and 300 |
| More nodes exist beyond `maxNodes` | Result is cut at the limit in `id` order and `truncated` is `NODES` |
| Stage lists arrive in a different order | Same output, byte for byte |
| A stage returns limitations only and no entities | Valid index with those diagnostics |
| A file's text, passed to the parser fake | Never appears in the index or the graph |
| Two revisions in one store | Independent; `put` of one does not change the other |
| Two stores | Independent |

## Acceptance criteria

Each one can be checked by a test. Never renumber them.

**Part A**

- **AC1** (FR-14) Given the hand-written `mern-orders` base revision, then the graph has 30 nodes and 26 edges; the outgoing edges of `Checkout` are `CALLS placeOrder`, `REFERENCES OrderItem` and `CALLS formatTotal`; its incoming edges are `REFERENCES` from `main.jsx` and from `Checkout.test.tsx`; and no edge points from `api.ts` `placeOrder` to `Checkout`. The same holds for head.
- **AC2** (FR-14) Given any graph, then every edge is in the outgoing list of its source and the incoming list of its target and nowhere else, both lists sum to the edge count, and each edge keeps its type, status, rule and evidence (for example `REQUESTS` from `placeOrder` to `POST /api/orders` is `inferred`).
- **AC3** (FR-14, SRS §3.5 "deleted caller") Given a base graph with a function and its caller and a head graph without them, then the base graph holds the edge, the head graph does not, and an edge in the head input whose target ID carries the base SHA is dropped with `DANGLING_DEPENDENCY`. No query returns a node of one revision from the other's graph.
- **AC4** (FR-14) Given the decoy, then `warehouse|warehouse/src/queue.ts|function|placeOrder` is a node with no edges in either direction, its key differs from the client's `placeOrder`, and no neighbour query from either reaches the other.
- **AC5** (FR-14, NFR-04) Given the same stage results with every list in a different order, when the index is assembled and serialized, then the JSON is byte-identical and every list follows the sort order above; neighbour results are identical too.
- **AC6** (FR-13, FR-14) Given an index that holds an unresolved reference with two candidates, then, read back through the store, it appears in the graph's `unresolvedReferences` with both candidates, no edge exists to either, and no neighbour query returns it or them through it.
- **AC7** (FR-14) Given duplicate entity IDs, an ID with the wrong SHA, and an assembled index that fails `RepositoryIndexSchema`, then each fails with `INVALID_STAGE_OUTPUT`, returns no index and holds no absolute path in its message. Given an unknown source or target, then only that item is dropped and reported, and the index is otherwise unchanged.
- **AC8** (FR-14) Given the same dependency reported twice with different status and evidence, then one edge remains with merged, sorted evidence and the status `inferred`. Given two types between the same entities, then two edges remain.
- **AC9** (FR-15) Given base and head graphs put into the in-memory store, then each is returned by its SHA, replacing one changes nothing about the other, `remove` removes only that one, and `get` of an unknown SHA fails with `GRAPH_NOT_FOUND`.
- **AC10** (FR-15) Given the exported conformance suite, then the in-memory store passes it, and the suite itself fails when run against a deliberately wrong store (for example one that returns outgoing edges for `incoming`).
- **AC11** (NFR-03, FR-17 groundwork) Given `OrderSchema` in the hand-written base graph, when walking `incoming` with `maxDepth` 10, then the result is exactly these nine nodes: `OrderSchema` 0, `Order` 1, `createOrder` 2, `POST /api/orders` 3, `placeOrder` 4, `Checkout` 5, `main.jsx` and `Checkout.test.tsx` 6, `index.html` 7. Each node is visited once, `truncated` is empty, and the edges are those between them. (Distances 1 to 5 equal the `expected.json` impacts. At 6 and 7 the plain walk adds `Checkout.test.tsx`, which F07 skips as a test-file edge. This is not impact analysis.) With `maxDepth` 3 the result is `OrderSchema`, `Order`, `createOrder` and `POST /api/orders`, and `truncated` is `DEPTH`. With `maxDepth` 10 and `maxNodes` 2 it holds `OrderSchema` and `Order` and `truncated` is `NODES` (at the default depth 1 it would also list `DEPTH`, because `createOrder` lies one step further). With both set to cut (`maxDepth` 3 and `maxNodes` 2), `truncated` lists both. A depth of 50 is lowered to 10 and 5,000 nodes to 300, both are listed in `limitsApplied`, and neither marks a complete result as truncated. With `limits` set to depth 2, a request for depth 5 is lowered to 2.
- **AC12** (NFR-03) Given a layer filter of `server` on a walk from `OrderSchema` over `incoming`, then no `client` node is returned, the walk does not pass through one, and `truncated` is empty because filtered nodes are not counted as left out. A start entity of another layer than the filter is still returned. An unknown ID fails with `ENTITY_NOT_FOUND`.
- **AC13** (FR-16) Given fake stages built from the hand-written base data, whose parse stage returns a promise, and recorded calls, when `runIndexing` runs, then the stages run in the order snapshot, parse, each resolver, assemble, with the parse result awaited before the first resolver runs; each resolver receives the earlier outputs; the result passes `RepositoryIndexSchema`; its entity keys equal those of `expected.json`; its dependencies equal its 26 `source, target, type, status` rows; its unresolved list is empty; and the request needed only a path and a ref. Given a stage that throws a `ChangeScopeError`, then the run fails with that error and returns no index.
- **AC14** (NFR-02, NFR-06) Given a snapshot whose file text and configuration text (`configFiles`) each contain a unique marker string, and a stage that returns a `PARSE_ERROR` limitation and one `INLINE_CODE_NOT_ANALYZED` limitation, then the serialized index contains neither marker, no configuration text and no other text beyond the allowed fragments, and `diagnostics` holds both limitations, sorted. Given stages that return no files at all, then the index is valid and empty, with their limitation.
- **AC15** (NFR-01, NFR-04) Given the files under `packages/engine/src/graph/`, then a Biome override fails `pnpm lint` when one imports a `node:` module, a network or database package, `apps`, or any engine folder other than `graph/` itself and the contracts, and a test that scans their import specifiers agrees. `assembleIndex` and `runIndexing` live in `packages/engine/src/pipelines/` and are covered by AC5, AC7 and AC13 with injected stages only. Importing a module outside these rules is the only thing this criterion checks; it makes no claim about transitive imports.

**Part B** — written now, built after F02 and F03 are Shipped and F04 is merged

- **AC16** (FR-16, G1) Given the real `mern-orders` repository at its base and head commits, when `pnpm --silent runner index <path> --ref <sha>` runs, then the output passes `RepositoryIndexSchema`, holds no `NOT_IMPLEMENTED` limitation, and the set of entity keys and of `source, target, type, status` rows differs from the base (and head) of `expected.json` by exactly the rows, missing or extra, listed in the Part B table for F10 and F11 until they ship, including until F11 ships the `routes/orders.ts` file `REFERENCES` `createOrder` row, and by nothing else. When F10 and F11 ship, their acceptance criteria require the sets to be equal. This criterion supersedes F01 AC8, and the two runner tests are updated with it.
- **AC17** (FR-16, SRS §3.5 first row) Given one commit that holds all six supported extensions, when only that commit is indexed with no pull request, no second revision and no branch other than the one named, then the index holds a `files` entry and a `file` or `document` entity for each of the six files, a graph can be built from it, and no `PARSE_ERROR` is reported. (That each file uses the correct grammar is F03 AC1.)
- **AC18** (FR-16, NFR-04) Given the same repository and ref run twice from different folders holding copies of it, then the two outputs are byte-identical; and the index of a repository with a syntax error in one file has a `PARSE_ERROR` diagnostic and the graph of the others.

## Open questions

None is BLOCKING. Questions 1 to 3 were decided by the owner on 2026-12-25 and are kept here with their numbers.

1. **Duplicate dependencies. Decided:** merge into one edge and keep the weaker status (`inferred`). Checked against the SRS: nothing says otherwise, and §3.3 and the CLAUDE.md rule that a path containing an inferred edge is inferred point the same way.
2. **Replacement by F11. Decided:** F11 must be able to remove or replace a link as well as an entity, including a link made by an earlier resolver, such as the `REFERENCES` to `createOrder`. Without this, the full equality with `expected.json` cannot hold after F11. **Built by F11:** a resolver can return `edits`, which replace entities, take evidence out of links and remove unresolved references. `applyEdits` applies them after each resolver, and links that point to a replaced entity point to the new one. An edit that names something that is not there is `INVALID_STAGE_OUTPUT`.
3. **Where the stage interfaces live. Decided:** engine-internal types in `packages/engine/src/pipelines/`, not contracts. Checked against the F03 spec: F03's input (commit SHA, package folders with layers, and for each file its path, package, layer, file type and text, supplied by F02), its output (`Entity[]` sorted by `id`, `Limitation[]`, internal records), the `<SHA>:<key>` IDs with `#2` numbering, the `{ type: 'style', selector }` details and the `PARSE_ERROR` and `INLINE_CODE_NOT_ANALYZED` codes all match "What F05 expects from other features" and AC13 and AC14. F03 makes `variable` entities where F11 will make `schema` and `model`, as the table in Part B says. F03 does not build `SourceFile` records, so F02 owns them, as the table says.
4. Not blocking: whether F05 should reject a dependency with no evidence once F04 ships. Recommended: no; F04's acceptance criteria require evidence, F05 passes it through.
5. Not blocking: `GraphStore` has no list or size method yet. F17 and NFR-09 retention (five most recent graphs) may need one, and can add it.
6. Not blocking: the 300 node and depth 10 limits are the SRS §5.1 values for a graph response. F07's own traversal limits (5,000 affected entities) are its own and are not lowered by this walk.
7. **Role to layer. Decided:** F02's spec defines it: a file's layer is its role table applied to the file's role, and F02 supplies it in `parsable` and `packages`. F05 still only takes the layer as given.
8. **Timing against the roadmap.** Part B is placed after F02 and F03 are Shipped and F04 is merged (week 5, G1). If F04 is late, Part A can still merge and G1's runner demonstration is the only thing at risk. Recommended: keep as written.

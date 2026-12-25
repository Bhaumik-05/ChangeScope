# 0003 — Graph store interface and conformance suite

**Status:** Proposed (F05 plan, 25 December 2026)

## Decision

1. `GraphStore` methods return promises: `put(graph): Promise<void>`, `get(sha): Promise<DependencyGraph>`, `has(sha): Promise<boolean>`, `remove(sha): Promise<boolean>`. The in-memory store resolves at once.
2. A `GraphStore` instance is scoped to one repository, because `get`, `has` and `remove` take only a commit SHA. The hosted layer keeps one store per repository (F17, as the F05 spec says); the store itself never sees a repository identifier. The store holds one graph per commit SHA and does not key on engine version. The graph records its version, and the hosted layer handles engine versions, as the F05 spec says. The four method signatures stay as they are.
3. `get` returns an in-memory `DependencyGraph`. A store that keeps graphs elsewhere (F17's Neo4j store) loads one on `get`. `neighbours` is a plain function over a graph, not a store method.
4. The conformance suite is a function, `runStoreConformance(makeStore)`, that returns a promise of a list of failures (empty means it passed). It is async because every store method is. It imports no test framework. It is exported from `@cs/engine/testing` (`packages/engine/src/testing/`), a subpath of the engine's `exports` map. F17 wraps it in its own `it`.

## Why

- The in-memory store never waits, but a database store must. A synchronous interface would force F17 to change every caller of the store. This is costly to reverse because F07, F17 and F19 will call it.
- A framework-free suite keeps `vitest` out of the engine's source and lets AC10 check "fails on a wrong store" with a plain assertion on the awaited list.
- Checked: `tsc` with `module: nodenext` resolves a `./testing` subpath that points at a `.ts` file.

## Rejected

- Synchronous store: simpler now, breaks when F17 arrives.
- `neighbours` as a store method so Neo4j can answer in the database: it would let a hosted store skip loading the graph. The spec lists four store methods and M04's check is "same neighbours for the same fixture", which `get` plus `neighbours` meets. Adding the method later is a compatible change.
- A suite that calls `describe` and `it` itself: needs `vitest` as an engine dependency.

## Consequence

F17 implements the four async methods, creates one store per repository, and must pass `runStoreConformance`.

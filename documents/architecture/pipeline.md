# Analysis pipeline

One comparison builds two separate indexes, compares them, then follows dependencies backwards in each. The engine’s report is saved before any optional step starts, which is how NFR-05 is met.

```mermaid
flowchart TB
    R["Resolve revisions<br/>merge base and head"] --> B["Index base"]
    R --> H["Index head"]
    B --> D["Detect changes"]
    H --> D
    D --> T["Trace impact, once per revision"]
    T --> K["Rank existing tests"]
    T --> S["Calculate scores"]
    T --> F["Compute 25 features"]
    K --> E["Engine report, saved"]
    S --> E
    F --> E
    E -->|"hosted only"| M["ML prediction or status"]
    M --> G["Gemini text or status"]
    G --> Z["Final report"]
```

## What happens inside one index

1. Read the tree and file contents from Git in one batch. Nothing is checked out.
2. Classify files by type, package and role, with a reason. Skip generated, vendored and oversized files, and record each skip.
3. Parse every file with Tree-sitter. A broken file produces a diagnostic and the rest continue.
4. Extract entities with ranges, signatures, complexity and token hashes.
5. Run the resolvers in order: JS/TS, styles, Express, HTTP clients, MongoDB. Later ones use links found by earlier ones.
6. Label each candidate link as resolved, inferred, unresolved or external.
7. Build the graph with separate incoming and outgoing lists.

The same input and engine version must always give byte-identical JSON. Lists are sorted by ID, and times stay outside the compared part.

## Worked example from SRS §3.4

A required field is added to `OrderSchema`. The impact travels against the dependency arrows:

| Distance | Affected | Link followed backwards | Status |
| --- | --- | --- | --- |
| 0 | `OrderSchema` | Changed |  |
| 1 | `Order` model | `USES_SCHEMA` | Resolved |
| 2 | `createOrder` | `WRITES` | Resolved |
| 3 | `POST /api/orders` | `HANDLED_BY` | Resolved |
| 4 | `placeOrder` | `REQUESTS` | Inferred |
| 5 | `Checkout` | `CALLS` | Inferred, because the path contains an inferred link |

This is the main acceptance test for the engine.

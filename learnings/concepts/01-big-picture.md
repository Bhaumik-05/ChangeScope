# 1. The big picture

**Summary:** ChangeScope reads two versions of a project, builds a map of each, compares the maps, and follows the links backwards from every change to find what it may affect.

## Real-life analogy

A water company must repair one pipe. Before closing it, an engineer looks at the **pipe map**, finds every house fed by that pipe, decides which houses to **check first**, and estimates how **risky** the repair is. Nobody has to open the pipe to know this.

| Water company | ChangeScope |
| --- | --- |
| Pipe map | Dependency graph |
| The repaired pipe | Changed entity |
| Houses without water | Affected entities |
| Houses to check first | Recommended tests |
| Risk of the repair | Risk score |

## Diagram

```mermaid
flowchart TB
    G["Git repository"] --> B["Index of base<br/>the old version"]
    G --> H["Index of head<br/>the new version"]
    B --> D["Detect changes"]
    H --> D
    D --> I["Trace impact"]
    I --> T["Rank tests"]
    I --> S["Calculate scores"]
    T --> R["Report as JSON"]
    S --> R
    R -.-> M["ML prediction<br/>later"]
    M -.-> A["Gemini summary<br/>later"]
```

Solid boxes work today. Dotted steps are planned.

## Inside one index

```mermaid
flowchart LR
    F["Files"] --> P["Parse"] --> E["Entities"] --> L["Links"] --> N["Graph"]
```

## Example

A developer adds a required `shippingAddress` field to `OrderSchema`. One line in one file, but:

1. The `Order` model uses that schema.
2. `createOrder` writes to that model.
3. `POST /api/orders` is handled by `createOrder`.

The endpoint may now reject orders, even though nobody touched its file. ChangeScope's job is to show that chain.

## Words to remember

- **Base / head:** the version before / after the change.
- **Entity:** one named thing in code, such as a function, component, endpoint or model.
- **Index:** all entities and links of one version.
- **Static analysis:** reading code without running it.

**Where in the code:** `packages/engine/src/pipelines/`

**Check yourself:** Why do we build two maps and not only one of the new version? <details><summary>Answer</summary>A deleted function exists only in the old version. Without the old map we could not say who depended on it.</details>

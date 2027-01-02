# 5. The dependency graph (F05)

**Summary:** F05 joins all entities and links of one version into a graph: entities are the dots (**nodes**), links are the arrows (**edges**).

## Real-life analogy

A metro map. Stations are nodes, tracks are edges. With the map you can answer "how do I get from here to there?" without visiting a single station.

## Direction matters

An arrow goes **from the user to the thing it uses**.

```mermaid
flowchart LR
    C["Checkout"] -->|"CALLS"| P["placeOrder"]
    C -->|"CALLS"| F["formatTotal"]
    M["main.jsx"] -->|"REFERENCES"| C
```

Read it as "Checkout depends on formatTotal". So if `formatTotal` breaks, `Checkout` is in trouble, not the other way round.

## Two lists for each node

| Node | Outgoing: what I use | Incoming: who uses me |
| --- | --- | --- |
| `Checkout` | `placeOrder`, `formatTotal` | `main.jsx` |
| `formatTotal` | none | `Checkout` |

Impact analysis needs "who uses me?" all the time. Keeping the incoming list ready avoids searching every link again. It is like a phone book that can also be searched by number.

## Checks before the graph is used

`assembleIndex` removes links whose ends do not exist, merges duplicates and sorts everything, so the same input always gives the same output.

## Where graphs are kept

```mermaid
flowchart LR
    G["GraphStore<br/>interface"] --> M["In-memory store<br/>works today"]
    G -.-> N["Neo4j store<br/>planned, F17"]
```

Both must pass the same test suite, `runStoreConformance`. It is like a wall socket: any plug of the right shape works. Impact is always calculated in memory. Neo4j will only save and show graphs.

**Where in the code:** `packages/engine/src/graph/`

**Check yourself:** `A` calls `B`, and `B` calls `A`. What is this called? <details><summary>Answer</summary>A dependency cycle. It adds to the risk score, because a change in one can come back to itself through the other.</details>

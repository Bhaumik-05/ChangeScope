# 7. Impact analysis (F07)

**Summary:** Start at each changed entity and walk the links **backwards**: who uses it, who uses those, and so on. Every result comes with the path that proves it.

## Real-life analogy

A bakery learns that one bag of flour was bad. It works backwards: which dough used the flour, which bread used the dough, which shops got the bread? The fewer steps away, the more urgent the check.

## Diagram

This is a real result for the changed `OrderSchema`:

```mermaid
flowchart LR
    S["OrderSchema<br/>changed"] -->|"distance 1<br/>USES_SCHEMA"| O["Order model"]
    O -->|"distance 2<br/>WRITES"| C["createOrder"]
    C -->|"distance 3<br/>HANDLED_BY"| E["POST /api/orders"]
    E -.->|"distance 4, inferred<br/>not built yet"| P["placeOrder"]
    P -.->|"distance 5<br/>not built yet"| K["Checkout"]
```

These arrows show the direction of **impact**, which is the opposite of the "uses" arrows in note 5.

## The algorithm: breadth-first search

Drop a stone in water. The rings reach near things first and far things later.

1. Ring 0: the changed entities.
2. Ring 1: everything that uses ring 0.
3. Ring 2: everything that uses ring 1 and has not been reached yet.
4. Stop when nothing is new, or at a limit.

The ring number is the **distance**. Because near rings come first, the first path found is always a shortest one.

## Rules

| Rule | Why |
| --- | --- |
| Base and head are walked separately | A path that mixes two versions never existed |
| One inferred step makes the whole path inferred | A chain is as strong as its weakest link |
| Links from test files are not followed | Tests are handled in note 9 |
| Limits: distance 10 and 5,000 entities per version | Large projects must still finish; reaching a limit is reported |

## "May be affected", not "is broken"

ChangeScope finds where to **look**. It does not run the code, so it cannot say that something fails.

**Where in the code:** `packages/engine/src/impact/`

**Check yourself:** Two files import `utils.ts`, but only one calls the changed function. Who is affected? <details><summary>Answer</summary>Only the code that calls it. An import alone joins the files, not every function in them.</details>

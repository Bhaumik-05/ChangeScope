# 8. Scores (F08)

**Summary:** Two scores from 0 to 100. **Structural impact** says how far a change reaches. **Heuristic risk** combines that with how dangerous the change looks. Both are plain arithmetic, with no AI.

## Real-life analogy

A school report card. The final mark is a sum of weighted subjects, and you can see the marks for each one. If the total looks odd, you can find out why. Our scores work the same way: every factor is listed.

## The formula

```text
points = min(value ÷ divisor, 1) × maximum
```

The `min` is a cap: 80 affected entities earn the same 35 points as 50.

## Diagram

```mermaid
flowchart LR
    A["Affected entities<br/>÷ 50, max 35"] --> S["Structural<br/>impact"]
    B["Direct dependents<br/>÷ 20, max 25"] --> S
    C["Longest distance<br/>÷ 6, max 20"] --> S
    D["Layers reached<br/>÷ 3, max 20"] --> S
    S -->|"max 50"| H["Heuristic<br/>risk"]
    E["Changed signatures,<br/>routes, schemas<br/>÷ 5, max 20"] --> H
    F["Added complexity<br/>÷ 10, max 20"] --> H
    G["In a cycle<br/>yes or no, max 10"] --> H
```

## Real example

The `OrderSchema` change, as the engine (0.5.0) calculates it today:

| Factor | Value | Calculation | Points |
| --- | --- | --- | --- |
| Affected entities | 3 | 3 ÷ 50 × 35 | 2.10 |
| Direct dependents | 1 | 1 ÷ 20 × 25 | 1.25 |
| Longest distance | 3 | 3 ÷ 6 × 20 | 10.00 |
| Layers reached | 1 | 1 ÷ 3 × 20 | 6.67 |
| **Structural impact** | | | **20.02** |
| Structural impact | 20.02 | 20.02 ÷ 100 × 50 | 10.01 |
| Changed interfaces | 1 | 1 ÷ 5 × 20 | 4.00 |
| Added complexity | 0 | | 0.00 |
| Cycle | 0 | | 0.00 |
| **Heuristic risk** | | | **14.01** |

When the HTTP links are built, the change will also reach the client, and the scores will rise.

## Be careful

- 14.01 is **not** "a 14% chance of a bug". It is a rule-based number for comparing changes.
- An entity that you changed yourself does not count as affected.
- The ML model (planned) will give a separate score. If it is missing, we show a status with a reason, **never 0**. A missing exam mark is not a zero.

**Where in the code:** `packages/engine/src/score/`. The weights are in `weights.ts`.

**Check yourself:** A change affects 100 entities. How many points for that factor? <details><summary>Answer</summary>35, the maximum. 100 ÷ 50 is 2, and the cap makes it 1.</details>

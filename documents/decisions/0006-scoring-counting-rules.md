# 0006 — What the scoring factors count

**Status:** Accepted on 31 December 2026 by dhruvrajsinh9765, with the approval of the F08 spec

SRS §3.6 gives eight factors and their weights, but not what some of them count. The owner of F08 chose these rules. They apply to the scores only. The weights and divisors stay as they are.

## Decision

| Factor in SRS §3.6 | Rule |
| --- | --- |
| Affected entities; direct dependents; longest distance | An affected entity that was itself changed does not count. One that was only renamed does. |
| Layers reached | The layers of the changed entities and of the counted affected ones |
| Changed signatures and added complexity | Changed entities in test files do not count, as in SRS §4.2 for the ML features. |
| Direct dependents | Those in base and in head are joined, and one that exists in both counts once. |
| Changed signatures, routes and schema fields | Each changed entity counts once. An added or deleted function is not a changed signature. A changed schema is 1, however many fields changed. An edited route path is 2: one endpoint deleted, one added. |
| Dependency cycle | Two or more entities that depend on each other through eligible edges, within base or within head. A function that only calls itself is not a cycle. |

Each contribution is rounded to hundredths of a point before the contributions are added, so the factors shown add up to the score.

### Wording for SRS §3.6

Added below the table:

> Affected entities, direct dependents and longest distance leave out entities that were changed themselves. Layers count those of changed and affected entities. Each entity with a changed signature, route or schema counts once, whatever the number of fields; added and deleted functions do not count as changed signatures. Direct dependents in base and head are joined. Signatures and complexity in test files do not count. Contributions are rounded to hundredths before they are added. A cycle has at least two entities and lies within one revision, base or head.

In the table, "schema fields" becomes "schemas".

## Why

- A commit that adds 30 functions which call each other affects no existing code. Counting them would give a high structural score to an isolated addition.
- A shared helper that reaches client and server touches three layers. Counting only affected ones would make 3 of 3 almost impossible.
- F06 knows that a schema changed, not which fields. Naming them needs a contract change and F11.
- Nothing proves that a deleted and an added endpoint are the same route, and moves are not guessed (M05).
- Adding tests should not raise the risk of a change.
- Ordinary recursion is not a structural risk.

## Consequences

- Callers edited in the same change do not count, so a large refactoring can get a low structural score.
- With the `member` links of decision 0005, a constructor that uses its own class is in a cycle.
- The number of affected entities in the score can be lower than the number of impacts in the report.
- F12 uses the same cycle rule for feature F20. How F13 to F16 and F19 count is decided in the F12 spec.

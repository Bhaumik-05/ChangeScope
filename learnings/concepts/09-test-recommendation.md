# 9. Test recommendation (F09)

**Summary:** F09 finds the existing Jest and Vitest files, checks which of them use changed or affected code, and ranks them, closest first, each with a reason.

## Real-life analogy

After changing a car's brakes, a mechanic tests the brakes first, then the wheels, and does not start with the radio. Every test may be useful, but some are much closer to the change.

## Diagram

```mermaid
flowchart LR
    F["formatTotal<br/>changed"] -->|"used by"| C["Checkout<br/>distance 1"]
    C -->|"rendered by"| T["Checkout.test.tsx<br/>rank 1"]
```

## Steps

1. **Find** the test files by their imports, names and the project's test configuration.
2. **Link** each test to the production code that it uses, directly or through test helpers.
3. **Keep** the tests linked to changed or affected code.
4. **Rank** them: smaller distance first, then proven before inferred, then by path.

The configuration is read as text and **never executed**, because it belongs to somebody else's project.

## Real example

We changed `toFixed(2)` to `toFixed(1)` in `formatTotal`. The engine answered:

```json
{
  "testPath": "client/test/Checkout.test.tsx",
  "rank": 1,
  "distance": 1,
  "status": "resolved",
  "reason": "Renders Checkout, which depends on the changed formatTotal at distance 1."
}
```

That is a good pick: the test expects `Total: 8.00`, and the new code would show `Total: 8.0`.

## When it finds nothing

For the `OrderSchema` change, no test is recommended today. `orders.test.ts` reaches the endpoint by an HTTP request through `supertest`, and that kind of link is not built yet (F11, task T24). So the report lists the schema, model, handler and endpoint under `entitiesWithoutTests`. This means "no **known** test", not "no test exists".

**Where in the code:** `packages/engine/src/tests/`

**Check yourself:** Does a recommended test fail? <details><summary>Answer</summary>We do not know. ChangeScope never runs tests. It only says which ones are worth running first.</details>

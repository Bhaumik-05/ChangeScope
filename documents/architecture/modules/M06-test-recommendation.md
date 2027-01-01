# M06 Test recommendation

Requirements FR-23–25 · [SRS 3.0](../../SRS01.md) · [Architecture](../README.md) · [F09 spec](../../specs/F09-test-recommendation/spec.md)

- **Parts:** `TestDiscoverer`, `TestMapper`, `TestRanker`. In `packages/engine/src/tests/` they are `findTestFiles`, `linksOf` and `recommendTests`.
- **Place in the pipeline:** discovery runs inside the snapshot stage, because a test file gets the role `test` before it is parsed. Mapping and ranking run when the report is assembled.
- **Discovery:** Jest and Vitest conventions, plus literal patterns read from configuration text. A configuration that needs execution is reported as a limitation.
- **Patterns:** those of the analyzed repository never become a `RegExp`. A state machine matches them in a time that is bounded by the size of the pattern and the path.
- **Mapping:** imports, rendered components, calls and matched routes from the test file, directly or through test helpers. It stops at the first production entity.
- **Ranking order:** distance from the changed entity, then resolved before inferred, then file path. Each test appears once, with its best reason. Each helper in between adds 1 to the distance, and a changed test file is a reason of its own at distance 0.
- **Deleted code:** use base mappings, but recommend only tests that still exist in head.
- **No match:** an empty list with an explanation, and a list of changed and affected entities without a known test.

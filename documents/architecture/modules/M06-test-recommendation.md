# M06 Test recommendation

Requirements FR-23–25 · [SRS 3.0](../../SRS01.md) · [Architecture](../README.md)

- **Parts:** `TestDiscoverer`, `TestMapper`, `TestRanker`
- **Discovery:** Jest and Vitest conventions, plus literal patterns read from configuration text. A configuration that needs execution is reported as a limitation.
- **Mapping:** imports, rendered components, calls and matched routes from the test file.
- **Ranking order:** distance from the changed entity, then resolved before inferred, then file path. Each test appears once, with its best reason.
- **Deleted code:** use base mappings, but recommend only tests that still exist in head.
- **No match:** an empty list with an explanation, and a list of affected entities without a known test.

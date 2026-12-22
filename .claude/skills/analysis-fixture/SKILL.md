---
name: analysis-fixture
description: Create or extend test fixtures for ChangeScope's analysis engine. Use when writing tests for parsing, resolution, graphs, change detection, impact or test recommendation (M02–M06).
---

# Analysis fixtures

A fixture is a tiny project with a known answer: `fixtures/<name>/base/`, `head/` when a change is tested, and `expected.json`.

- Work out `expected.json` by hand from the source and SRS §3.3 **before** running the engine. Never paste engine output in as the expected result: that only proves the engine agrees with itself.
- State the full expected set, so an extra link fails the test as well as a missing one.
- For each link check type, direction (consumer to what it uses), status, rule and source range.
- Pair every positive case with a near miss that must not link: the same name in an unrelated package, two services with the same route, a computed class name, an unknown base URL. Expect an entry in the unresolved list with its reason.
- Keep each fixture to one idea and as few files as possible. Extend `mern-orders` only for whole-pipeline tests.
- Fixture code is data. Never install, import or run it, and keep it out of the workspace, linter and test runner.
- When engine behaviour changes on purpose, update the spec, then the expected result, then the code.

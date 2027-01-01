# F09 — Follow-ups

Verified on 2027-01-01. Each item below needs a change to a spec, so the verification round did not
make it. The first one leaves a criterion unmet.

## Open

### 1. AC12 fails when the edit of a test file only deletes code

- **Priority:** fix first, in one small spec change after F09 ships.
- **Effect:** the edited test is not recommended, and the report can say `NO_MATCHING_TEST`.
- **Reproduce:** in base, `a.test.js` has `function unused() { return 1; }` before its tests. Head
  deletes that line only. Expected by AC12 and the edge case "Only a test file was edited": the test at
  distance 0. Actual: no recommendation. The same holds for a deleted method of a class in the test.
- **Cause:** the spec disagrees with itself. "Recommendations" asks for an entity of the file that is a
  start **in head**, and a deleted one has none.
- **Suggested fix:** when a test file has only starts in base, recommend it at distance 0, and name the
  entity by its base ID. Change that sentence and the `entityId` row, then `ownChange` in `recommend.ts`.

### 2. A `vite.config.*` is ignored beside a `vitest.config.e2e.*`

- **Priority:** fix first, in one small spec change after F09 ships.
- **Gives wrong results without a warning.**
- **Effect:** the unit tests of such a project can be missing, without a limitation.
- **Reproduce:** `vite.config.ts` with `test.include: ['unit/*.js']` beside `vitest.config.e2e.ts` with
  `test.include: ['e2e/*.js']`. `vitest list` finds `unit/a.js`; the engine finds only the file in `e2e`.
- **Suggested fix:** only a plain `vitest.config.<ext>` hides the Vite one. Change the "Setup" table.

### 3. `test.root` of Vitest is not read

- **Priority:** fix first, in one small spec change after F09 ships.
- **Gives wrong results without a warning.**
- **Effect:** files outside that folder are listed as tests and can be recommended, without a limitation.
- **Reproduce:** `export default { test: { root: 'app' } }` with `a.test.js` and `app/b.test.js`. Vitest
  5.1.2 finds only the second; the engine finds both.
- **Suggested fix:** add the key to the table in "Reading a configuration".

### 4. `testMatch: []` names no file, but switches the filter off in Jest

- **Priority:** fix first, in one small spec change after F09 ships.
- **Effect:** no test file is found, without a limitation. Jest 30.5.2 takes every script file.
- **Suggested fix:** give `TEST_CONFIG_NOT_READ` and use the defaults. Doing as Jest does would give
  every source file the role `test` and hide it from the impact.

### 5. Two sentences in other specs

- F08 spec, "Out of scope": "Until it ships, the report says so" is no longer true.
- F02 spec, "Test files": the list of files that are read leaves out `vitest.workspace.*`.

### 6. Indexing a large project is close to the time limit (not caused by F09)

- **Effect:** a comparison of two revisions of GrowthBook (5,322 source files) took 487 s on a laptop,
  and SRS §5.1 allows 10 minutes. 480 s of it is indexing and change detection; F09 took 3.6 s after it.
- **Reproduce:** `runner analyze` on commit `e10a27e8` of GrowthBook and its parent.
- **Suggested fix:** profile F03 and F04 before G2.

## Known and accepted

- Patterns are limited by their size, not by the length of the paths. The worst pattern that is accepted
  takes about 8 ms for a path of 100 characters, and about 270 ms for one of 4,096.

## Measured (riskiest assumption of the plan)

| GrowthBook commit | Changed | Impacts | Mappings | Recommended | `testMappings` | Report |
| --- | --- | --- | --- | --- | --- | --- |
| `c522cd32` | 27 | 28 | 116 | 114 of 1,163 | 0.03 MB | 23.4 MB |
| `e10a27e8` | 54 | 2,201 | 1,609 | 531 of 1,162 | 0.50 MB | 28.9 MB |

The mappings stay small here. They are not what makes the report large.

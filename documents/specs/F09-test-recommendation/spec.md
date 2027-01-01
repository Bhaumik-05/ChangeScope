# F09 — Test recommendation

**Status:** Verified <!-- Draft → Approved → Planned → Building → Verified → Shipped -->
Approved: spec, dhruvrajsinh9765, 2027-01-01 (typed on the computer of Raj Mevawala)
Approved: plan, Raj Mevawala, 2027-01-01
**Requirements:** FR-23, FR-24, FR-25. Touches NFR-01, NFR-02, NFR-03, NFR-04, NFR-06.
**Depends on:** F04 (Shipped), F07 (Shipped). It also fills lists of the report of F08 (Shipped) and extends a rule of F02 (Shipped). F11 (Not started) is not needed to build it, but see "`mern-orders`".
**Owner:** Raj

## Goal

For a comparison of two revisions, the report lists the existing Jest and Vitest files that are worth running, best first, each with a reason. It also lists the changed and affected entities that no existing test reaches.

## In scope

- Finding the Jest and Vitest test files of a revision, by convention and by patterns read from configuration text (FR-23)
- Linking test files to the changed and affected entities that they use, also through test helpers (FR-24)
- The list of entities without a known test (FR-24)
- Ranking, reasons, and an explanation when the list is empty (FR-25)
- Giving the role `test` to a test file that F02 does not recognize
- The contract changes below, in one small pull request of their own

## Out of scope

- Running a test, measuring coverage, or saying that a test will fail (AC-05, SRS §3.4)
- Other test frameworks, such as Mocha, `node:test`, Playwright and Cypress. Their files are counted in a limitation.
- Endpoints and the links of requests to them, those of supertest included (F11). F09 uses such a link like any other. Its rules are tested here on hand-written graphs.
- Test files with the extension `.mjs`, `.cjs`, `.mts` or `.cts` (AC-03). F02 reports these types.
- Reading which modules a test mocks
- Suggested scenarios (F16) and showing the results (F20, F21)

## Behaviour

### Terms

- A **test file** is a file that "Finding test files" gives for a revision.
- **Test code** is every entity with the layer `test`. It includes helpers, such as a `renderApp` in a file that imports `@testing-library/react`.
- A **start** is a changed entity where impact starts (F07). A file that was only renamed is none.
- A **relevant entity** of a revision is a start or an impact (F07) in it. Its **own distance** is 0 for a start, else the `distance` of the impact.

### Finding test files (FR-23)

Only `.js`, `.jsx`, `.ts` and `.tsx` files without a `skipReason` can be test files, and never a `.d.ts` file. A file is a test file when it has one of the two frameworks and matches the patterns of that framework.

**Setup.** A folder has a setup for a framework when one of these is directly in it:

| Framework | Configuration file | Listed in a dependency field of `package.json` |
| --- | --- | --- |
| `jest` | `jest.config.*`, also with a further part, as in `jest.config.unit.js`; or the key `jest` in `package.json` | `jest`, `react-scripts` |
| `vitest` | `vitest.config.*`, also with a further part. Only when the folder has none: a `vite.config.*` with a `test` object. | `vitest` |

The extensions are `js`, `ts`, `mjs`, `mts`, `cjs` and `cts`, and for Jest also `json`.

**Framework of a file**, first match:

1. It imports `vitest`: `vitest`. It imports `@jest/globals` or `jest`: `jest`.
2. It imports another test framework that F02 knows (`mocha`, `node:test`, `cypress`, `@playwright/test`): none.
3. The nearest folder at or above it that has a setup, or whose `package.json` lists `mocha`, decides. With one setup, it is that framework. With both, it is the first whose patterns match the file, Jest first. With only `mocha`, it is none, because Mocha tests need no import either.
4. Otherwise none.

**Patterns.** Those of the configuration files of its framework in the nearest folder at or above the file that has one. Several in one folder are alternatives: matching one is enough. Without a configuration file, or for what it does not set, the defaults of Jest 30 and Vitest 5 hold, where `<ext>` is one of the four extensions above:

| Framework | Default |
| --- | --- |
| `jest` | In a `__tests__` folder, or named `*.test.<ext>`, `*.spec.<ext>`, `test.<ext>` or `spec.<ext>`. When only `react-scripts` is listed, the file must also be under `src` of that folder. |
| `vitest` | Named `*.test.<ext>` or `*.spec.<ext>` |

`testMatch` and `testRegex` are one setting, as in Jest: the default holds only when neither could be read.

So a folder name alone never makes a test file (SRS FR-06): a `__tests__` folder counts only where the project uses Jest.

### Reading a configuration (FR-23, NFR-01)

A configuration is read as text and never run. These keys are read:

| Framework | Keys |
| --- | --- |
| `jest` | `testMatch`, `testRegex`, `testPathIgnorePatterns`, `roots`, `rootDir` |
| `vitest` | `root`, and in `test`: `include`, `exclude`, `dir` |

- The object is the JSON text, or what a script exports by `export default` or `module.exports`: an object literal, `defineConfig(…)` around one, or a `const` of the same file that holds one of these. A value must be a string or a list of strings.
- A pattern means what it means in Jest and Vitest, with the folder of the configuration file as its root and the repository root read as `/`. A `testMatch` list is applied in its order, so a later `!` pattern excludes.

**What cannot be read.** What could be read is used, and the default holds for the rest. There is one `TEST_CONFIG_NOT_READ` limitation, with the path, for each configuration file of which at least one of these is true:

- The exported value has another form, such as a function, or the file is too large or not valid
- One of the keys has a value that is not literal
- The object, or its `test` object, holds a spread
- It is a `vitest.workspace.*` file, or it sets `projects`, `workspace` or `preset`. The presets of `ts-jest` are an exception, because they set no pattern.
- `rootDir`, `root`, `roots` or `dir` leads out of the folder of the file
- A pattern is not valid, or could take more than a bounded time to match. Patterns come from the analyzed repository, so such a one is refused, not tried (NFR-03). This is decided from the text of the pattern alone, never from elapsed time, so that every computer gives the same result (NFR-04).

A `vite.config.*` that cannot be read counts only when its folder lists `vitest`. Otherwise it is ignored without a limitation.

**Other frameworks.** One `UNSUPPORTED_TEST_FRAMEWORK` limitation for the revision gives the number of files that could be a test file by their extension, have no framework by the steps above, and either are named `*.test.<ext>`, `*.spec.<ext>` or `*.cy.<ext>` or import a framework of step 2. Files that only the patterns leave out are not counted.

Both limitations are diagnostics of the index, so F08 lists them with their revisions.

### The role of a test file

F02 gives the role `test` by rule 2, from a name or an import. Rule 2 now also applies to every test file that F09 finds. When nothing else in rule 2 applies, its evidence is `test-file:jest` or `test-file:vitest`. So F04, F07 and F08 treat `__tests__/order.js` as a test, not as production code.

A file that F02 calls `test` and that is no test file, such as a helper or an excluded spec, keeps its role. It is test code and is never recommended.

### Linking tests to entities (FR-24)

For each revision, a test file is linked to an entity outside that file when a dependency leads from an entity of the test file to it, directly or through test code only. Every dependency type counts: `IMPORTS`, `CALLS`, `REFERENCES`, `RENDERS`, `USES_HOOK`, `REQUESTS` and the others. An unresolved reference and its candidates never count (SRS §3.3).

- Links from a function declared inside the test file count for the file.
- Following stops at the first production entity. What lies behind it is F07's result.
- As in SRS §3.3, importing a module links the test to the `file` entity only. When another function of that module changes, the import alone is no link to it.
- The links of a mocked module count as if it were not mocked.

A **mapping** is such a link to a relevant entity. The report holds no other links.

| Field of `TestMapping` | Value |
| --- | --- |
| `testPath` | The path of the test file in head |
| `entityId` | The relevant entity, in its revision |
| `evidence` | The range in the test file, in that same revision, where the first link starts |
| `status` | `inferred` when a link between the test file and the entity is inferred, else `resolved` |

- **One mapping for each test and entity.** When several chains lead to the entity, the one with the fewest links counts, then a resolved one, then the one with the earliest range. Of two links with the same ends, the order is that of F07.
- **Base and head.** Entities are matched as F06 matches them. When a test has a mapping to both sides of an entity, the better one by steps 1, 2 and 4 of "Recommendations" is kept.
- **When a base mapping counts.** To an entity with no head side, always. To one with a head side, only when the same test is also linked to that side in head. So a test that no longer uses an entity is not recommended for it, and an unchanged function that called deleted code still leads to its tests.
- **Only tests that exist in head.** A mapping in base counts when its test file is also a test file in head, under the same path or the one that Git's rename gives it.

`testMappings` is sorted by `testPath`, then `entityId`.

### Recommendations (FR-25)

A test file of head is recommended when it has a mapping, or when one of its own entities is a start in head. Each is listed once, with its best reason.

- **Distance** of a mapping: the own distance of the entity, plus 1 for each test code entity between the test file and it. So 0 means that the test uses changed code itself.
- **Status** of a mapping as a reason: `inferred` when the mapping or the impact of its entity is inferred, else `resolved`.
- **A changed test file** is a reason with distance 0 and the status `resolved`.

The best reason of a test is chosen, and then the tests are ranked, in this order:

| Step | Best reason of one test | Order of the tests |
| --- | --- | --- |
| 1 | Smaller distance | Smaller distance |
| 2 | `resolved` before `inferred` | `resolved` before `inferred` |
| 3 | A mapping before the change of the test file itself | `testPath`, in code-unit order |
| 4 | An entity in head before one in base | |
| 5 | Smaller `entityId` | |

| Field of `TestRecommendation` | Value |
| --- | --- |
| `testPath` | The path in head |
| `rank` | 1, 2, 3, … without gaps or ties |
| `distance`, `status` | Those of the best reason |
| `entityId` | The entity of the best reason. For a changed test file, its own start in head with the smallest ID. |
| `reason` | One sentence, see below |

**The reason** names the entity and how the test file uses it: imports, calls, renders, requests or, for any other link, uses. For a chain through test code it says so. It then says that the entity was added, modified or deleted, or at which distance it depends on a changed entity, and names the first of `causedBy` and the number of others. For a changed test file it says that the file itself was added or modified. An inferred reason says that it is inferred, and one in base speaks of the base revision. "Renders" stands for a `RENDERS` link and for a `REFERENCES` link with the rule `jsx`, which is what F04 gives for JSX in a test file. It holds names only, never source text (NFR-02).

`testRecommendations` is sorted by `rank`.

### Entities without a known test (FR-24)

`entitiesWithoutTests` holds the ID of each changed or affected entity that no test file reaches through any chain of links. Base and head are matched first, so an entity is listed at most once: by its ID in head, or in base when it has no head side. That is a deleted entity, or one in a file that head could not analyze.

- An entity with a head side is judged by the links and test files of head. One without is judged by those of base, and there only test files that still exist in head count.
- A chain may pass through production and test code, whether affected or not, and through inferred links. The limits of F07 do not apply to it.
- Test code, packages and files that were only renamed and are not affected are never listed.

The list is sorted. It means "no known test", and never "untested": a test can use code in a way that a static link does not show.

### What is reported when something is missing (NFR-06)

| Code | When |
| --- | --- |
| `NO_TEST_FILES` | `changedEntities` is not empty, no test is recommended, and head has no test file |
| `NO_MATCHING_TEST` | `changedEntities` is not empty, no test is recommended, and head has test files. The message gives their number. |
| `POSSIBLE_TESTS_NOT_FOLLOWED` | A relevant entity outside test code is a candidate of an unresolved reference in test code. One for each entity, with its path and range, its revision, its qualified name and the number of test files that hold such a reference or reach it through test code. Only test files of head that are not recommended count, and with none left there is no limitation. The entity is taken in head when it is relevant there, else in base. |
| `TEST_CONFIG_NOT_READ`, `UNSUPPORTED_TEST_FRAMEWORK` | See above |

The first two have no path and no `revisions`. When no entity changed, nothing can match, and neither is given.

`TESTS_NOT_ANALYZED` of F08 is removed.

### The report

| Field | Value |
| --- | --- |
| `testFiles` | **Every** test file of head, sorted by path, with `framework` (`jest` or `vitest`) and `package`. Its length says how much was searched. |
| `testMappings`, `testRecommendations`, `entitiesWithoutTests` | As above |
| `baseEntities`, `headEntities` | By F08's rule, also every entity that these lists name |

Scores and factors do not change. F09 works in memory on the result of F07. It reads no source text beyond what finding test files needs. The engine's output changes, so `ENGINE_VERSION` is raised.

### Contract changes

One small pull request of its own, merged before the other tasks. Nothing stores these shapes yet.

| Contract | Change |
| --- | --- |
| `AnalysisReport` | New `entitiesWithoutTests`: a list of entity IDs |
| `TestRecommendation` | New `entityId`: the entity of the best reason |

### `mern-orders` (worked by hand)

`OrderSchema` is the only start. Both test files import `vitest` and match its default names, so `testFiles` is `client/test/Checkout.test.tsx` (package `client`) and `server/test/orders.test.ts` (package `server`).

**Hand-written graph:** `expected.json`, plus the inferred `REQUESTS` link that F11 will make from `orders.test.ts` to `POST /api/orders`. The IDs are those of head.

| Rank | Test | Entity | Own distance | Mapping | Recommendation |
| --- | --- | --- | --- | --- | --- |
| 1 | `server/test/orders.test.ts` | `POST /api/orders` | 3 | `inferred` | distance 3, `inferred` |
| 2 | `client/test/Checkout.test.tsx` | `Checkout` | 5, inferred | `resolved` | distance 5, `inferred` |

`entitiesWithoutTests` holds the document `index.html` and the file `main.jsx`. Without the `REQUESTS` link, `orders.test.ts` is not recommended, because neither `app` nor `app.ts` is affected in this graph.

**Real run until F10 and F11 ship:** only F04's links exist.

| Rank | Test | Entity | Own distance | Mapping | Recommendation |
| --- | --- | --- | --- | --- | --- |
| 1 | `server/test/orders.test.ts` | `server/src/app.ts`, file, by `IMPORTS` | 4 | `resolved` | distance 4, `resolved` |

`Checkout` is not affected yet, so its test is not recommended. `entitiesWithoutTests` is empty: `orders.test.ts` reaches all five entities through `app.ts`. The report has no limitation.

## Changes to other specs

For those features, unless a row says otherwise.

| Where | Change |
| --- | --- |
| F02 | Made by F09: rule 2 of "Roles", the evidence `test-file:<framework>`, and reading the test configuration files, which are also handed over for discovery. Their text reaches no index or report. The roles of `mern-orders` do not change. |
| F08 | Made by F09: AC2, AC18 and the text below its `mern-orders` table. `TESTS_NOT_ANALYZED` is gone. |
| F07 | Nothing. Its known limitation about helpers without the role `test` stays. |
| `contracts.md`, class diagram, README, `CLAUDE.md` | Made by F09: the new fields and the finished lists |
| F11 | Reads **supertest in test files** as a third HTTP client, next to fetch and Axios, and makes an inferred `REQUESTS` link from the test code to the endpoint: `request(app).post('/x')` and `const api = request(app); api.post('/x')`. An ambiguous or computed path stays unresolved. It adds the row to `expected.json` and updates AC2 here. |
| SRS AC-11 and §3.3 | With F11: AC-11 names supertest in test files, and the `REQUESTS` row names test files as a source. See open question 1. |
| F12 | "Exclude tests" (SRS §4.2) uses the role `test`, so it follows the new rule |
| F16 | "Unmapped impacts" of FR-32 are `entitiesWithoutTests` |
| F20, F21 | Show "no known test", not "untested". Show the evidence path of a test through `entityId`. Say that a recommended test was not run. |

## Edge cases

| Case | Expected result |
| --- | --- |
| Base equals head, or only comments changed | No recommendation, mapping or entity without a test, and no limitation from F09. `testFiles` is filled. |
| Only a test file was edited | That test, distance 0, with itself as the reason |
| A new test file | The same, as added |
| A test file was deleted | Never recommended, also when it used deleted code |
| A test in an `e2e` folder that imports `@playwright/test` | Not a test file. Counted in `UNSUPPORTED_TEST_FRAMEWORK`. |
| A `*.test.ts` file in a project with no setup for Jest or Vitest, and no import of them | The same |
| `__tests__/helpers/host.ts` where `testPathIgnorePatterns` holds `/__tests__/helpers/` | Not a test file. Its role is what F02's other rules give. |
| A test file with the same syntax error in base and head | In `testFiles`. Links in the broken part are missing, and the `PARSE_ERROR` is in the report. |
| A syntax error that is new in a test file | F06 reports the file as modified, so it is recommended at distance 0 |
| Only files were renamed | No recommendation, and `NO_MATCHING_TEST` or `NO_TEST_FILES` |
| A test file that F02 skipped, such as an oversized one | Not in `testFiles`. Its `FILE_TOO_LARGE` is in the report. |
| One test uses three changed functions | Three mappings, one recommendation |
| Only CSS changed | Tests of the components that use the selector, once F10 ships |

## Acceptance criteria

Each one can be checked by a test. Never renumber them.

- **AC1** (FR-23, FR-24, FR-25, SRS §3.4, §3.5) Given a React test and a server test that map to affected entities, which are the hand-written `mern-orders` graphs with the `REQUESTS` link, then each existing test file is ranked once, with a reason, and `testFiles`, `testMappings`, `testRecommendations` and `entitiesWithoutTests` are as in "`mern-orders`". The test supplies the rules and ranges of the links and the two test files, because `expected.json` has none of them. The reasons say "requests" and "renders". The recommended paths are the `recommendedTests` of `expected.json`.
- **AC2** (FR-23, FR-24, FR-25) Given the real `mern-orders` repository, then `runner analyze` prints the real run of "`mern-orders`": two test files, one mapping, one recommendation, no entity without a test and no limitation. F10 and F11 update this criterion when they ship.
- **AC3** (FR-23) Given a folder that lists `jest` and one that lists `vitest`, each with `a.test.ts`, `b.spec.jsx`, `test.js`, `__tests__/c.js`, `test/d.js`, `e.ts`, `f.test.mjs`, `h.test.helpers.ts` and `__tests__/g.d.ts`, then the test files are the first four in the Jest folder and the first two in the Vitest folder, each with its framework and package. Given a folder that lists only `react-scripts`, then `src/a.test.js` is a test file and `scripts/a.test.js` is not.
- **AC4** (FR-23, AC-05, must not) Given files named `*.test.ts` that import `@playwright/test`, `node:test` and `mocha` in a package that lists `jest`, one in a package with no setup and no test import, and one with no import in a package that lists only `mocha` below a root that lists `jest`, then none is a test file, none is recommended although each uses a changed function, and there is one `UNSUPPORTED_TEST_FRAMEWORK` with the number 5. Given also `a.cy.ts` in the package with no setup, `login.ts` that imports `@playwright/test`, `data.test.json` and `b.test.mjs`, then the number is 7. Given a file that imports `vitest` in a package that lists only `jest`, then its framework is `vitest`. Given a package that lists neither below a root that lists `vitest`, then the setup of the root counts. Given a folder with both and a test without an import, then it is `jest` when the patterns of Jest match it, and `vitest` when only those of Vitest do.
- **AC5** (FR-23) Given each form of "Reading a configuration" (JSON, the `jest` key, `export default`, `module.exports`, `defineConfig`, a `const`) and each of its keys with a literal value, then exactly the files that the patterns name are test files, with no limitation. This includes `testMatch: ["**/test/**/*.test.(ts|js)"]`, `testPathIgnorePatterns: ['/__tests__/helpers/', '\\.helper\\.ts$']`, `include: ['test/unit/**/*.test.{js,ts}']`, a `!` pattern before and after another one, and two Vitest configurations in one folder. Given a configuration with only `testRegex: '\\.it\\.js$'`, then `a.it.js` is a test file and `a.test.js` is not. Given a `vite.config.ts` beside a `vitest.config.ts`, then only the second counts.
- **AC6** (FR-23, NFR-06) Given a configuration for each item of "What cannot be read", then there is one `TEST_CONFIG_NOT_READ` with its path, its readable keys still apply, and the defaults hold for the rest. Given `preset: 'ts-jest'` alone, and a function-valued `vite.config.ts` in a folder that does not list `vitest`, then there is no limitation.
- **AC7** (FR-25, NFR-01, NFR-03, SRS §3.5) Given a repository whose test files, configuration files, setup files and `package.json` scripts would each write a marker file when run, then no marker is written. Given `testRegex: '(a+)+$'` and a file whose path has 40 times `a` and then `!`, then the analysis ends within the normal time limit of a test, with `TEST_CONFIG_NOT_READ`. The same pattern gives the same result when no path could match it slowly.
- **AC8** (FR-23, FR-06) Given `server/__tests__/order.js` in an Express package that lists `jest`, with no test import, then its role is `test` with the evidence `test-file:jest`. When it calls a changed function, it is a recommended test and not an impact, and does not count towards a score. Given the same folder in a package without Jest, then the role is unchanged and the file is an impact. Given `mern-orders`, then no role or evidence changes.
- **AC9** (FR-24) Given tests that import a changed file, call a changed function, render a changed component with JSX, use a changed type, and call a changed function from a function declared inside the test file, then each has one mapping with the range of that use and the status `resolved`, and distance 0. The reasons say imports, calls, renders, uses and calls. Given a test with `vi.mock('./api')` that calls a changed function of `./api`, then it is mapped as well.
- **AC10** (FR-24, must not) Given a module with two functions, of which one changed, and a test that imports the module and calls only the other, then the test has no mapping and is not recommended. Given a test with a function of the same name as a changed one in another file, then neither.
- **AC11** (FR-24) Given a test that calls `renderApp` in a helper with the role `test`, which renders a changed component, then the test has a mapping to the component with the range of the call in the test file, distance 1, and the helper is not recommended. Given two helpers that call each other, then the analysis ends. Given a link of the chain that is inferred, then the mapping is `inferred`.
- **AC12** (FR-25) Given an edited test file, an added one, and a test that uses a changed helper in test code, with no production change, then all three are recommended at distance 0 and each reason says why. Given a test file that was only renamed, or in which only comments changed, then it is not. Given an edited test that also calls a changed function, then its reason is the function.
- **AC13** (FR-25) Given tests at the distances 0, 1 and 1 with an inferred link, and two that are equal apart from their path, then the ranks follow distance, status and path, from 1 without gaps. Given a test with several mappings, then it is listed once, and its `distance`, `status`, `entityId` and `reason` all belong to the mapping that the order of "Recommendations" puts first. A test with a resolved distance 2 comes after one with an inferred distance 1.
- **AC14** (FR-25, SRS §3.5) Given a deleted function that an unchanged test called in base, then the test is recommended at distance 0 through the base mapping, whose `entityId` is the base ID, and the reason says that the function was deleted. Given that the test file was deleted as well, then it is not recommended and not in `testFiles`. Given that it was renamed, then the head path is recommended. Given a production function that is unchanged, called the deleted one and is used by a test, then that test is recommended too, at distance 1. That holds also when the production function reaches another changed entity at distance 4 in head. Given a modified function that a test called in base, and that the edited test no longer uses, then the test has no mapping to it, and its reason is that the file itself was modified. No mapping or reason joins base and head.
- **AC15** (FR-24) Given an entity that changed in both revisions and that one test uses in both, at the same distance, then there is one mapping, with the head ID.
- **AC16** (FR-24) Given a changed function that only an affected function calls, and a test of that caller, then neither is in `entitiesWithoutTests`. Given an affected function that no test reaches, then it is listed by its head ID. Given a deleted function that only a deleted test used, then it is listed by its base ID. Given an entity in a file that is oversized in head only, then it is judged and listed by its base ID. Given test code, a package and a file that was only renamed, then none is listed. Given a changed entity that a test reaches only through 12 links, then it is not listed, and the test is not recommended.
- **AC17** (FR-24, NFR-06, must not) Given a changed method that is a candidate of an unresolved call in two test files, then neither is mapped or recommended through it, and there is one `POSSIBLE_TESTS_NOT_FOLLOWED` with the number 2. Given that one of them is recommended for another reason, then the number is 1. Given that both are, then there is none. Given that the call is in a helper whose only test is recommended, then there is none.
- **AC18** (FR-25) Given a changed function and no test file in head, then the list is empty with one `NO_TEST_FILES`. Given three test files that do not reach it, then it is empty with one `NO_MATCHING_TEST` with the number 3, and the function is in `entitiesWithoutTests`. Given only a renamed production file, then `NO_MATCHING_TEST` is given as well. Given no changed entity, then the list is empty with neither.
- **AC19** (FR-23, NFR-03, NFR-06) Given an unchanged test file with the same syntax error in both revisions around its only use of a changed function, then it is in `testFiles`, not recommended, and the report has the `PARSE_ERROR`. Given that the error is in head only, then it is recommended because the file itself was modified. Given an oversized test file, then it is not in `testFiles` and the report has the `FILE_TOO_LARGE`. Given a test of an entity that F07's limit cut off, then it is not recommended and the report has the limitation of F07.
- **AC20** (FR-23, NFR-02, NFR-06) Given a report with recommendations, then `testFiles` has every test file of head, `testMappings` names only relevant entities, and no ID of the four lists is missing from `baseEntities` or `headEntities`. Given a marker string in the comments, test titles, string literals and configuration files of the repository, then it appears nowhere in the report.
- **AC21** (NFR-04) Given two runs on the same revisions, and one with every input list in another order, then the reports are byte-identical as JSON.
- **AC22** (FR-22, FR-25) Given a comparison with and without its test files, where no test file changed, then both scores and all factors are equal.
- **AC23** (FR-24, FR-25) Given a report without `entitiesWithoutTests`, or a recommendation without `entityId`, then the contract rejects it.

## Known limitations

- **Mocks are not read.** A test that replaces a module with `jest.mock` or `vi.mock` is still linked to it and to what lies behind it. Some recommended tests will not run the changed code.
- Setup files named in a configuration (`setupFiles`) are used by every test without a link, so a change in one recommends no test. The same holds for a changed test configuration.
- A configuration in another folder or with another name, given by `--config`, is not known. Nor is a selection of tests in a `package.json` script.
- Names that Jest maps itself with `moduleNameMapper` are not resolved by F04, unless a `tsconfig.json` has the same alias. Tests that import through them have no link.
- A helper that F02 does not call `test` is production code for the engine: it is listed as affected, and its own steps count in the distance of F07.
- Tests written inside production files (Vitest `import.meta.vitest`) are not found.
- A change in a widely used module can recommend most tests of a project. There is no limit on the number.
- Until F11 ships, a server test reaches a route only by importing the application.

## Open questions

None is BLOCKING.

1. Not blocking, but the approver decides: **supertest in F11.** SRS AC-11 limits HTTP matching to fetch and Axios, while FR-24 asks for matched route references from tests. The owner chose that F11 makes this link. It needs the SRS wording under "Changes to other specs". Recommended: accept it here, and record it as a decision together with the F11 spec.
2. Not blocking, but the approver decides: when `changedEntities` is empty, no limitation explains the empty list of tests. Recommended: keep, because the empty list of changes explains it.
3. Not blocking, but the approver decides: a spread in a configuration always gives `TEST_CONFIG_NOT_READ`, also when it sets no pattern. Recommended: keep, because the engine cannot tell.
4. Not blocking (G2): the size of `testMappings` when many tests share one helper that uses many changed entities. Recommended: measure it with the size of the report, before F17 stores reports.
5. Not blocking, but the approver decides: **each step through test code adds 1 to the distance.** So a test that uses changed code through a helper ranks with one that directly uses a caller of changed code. The alternative is to add nothing. Recommended: keep, because FR-25 puts direct test links first.
6. Not blocking, but the approver decides: **a changed test file ranks at distance 0**, equal to a test that uses changed code itself. The alternative is to put such tests after those. Recommended: keep.
7. Not blocking, but the approver decides: in a folder with both frameworks, a file that both would run is listed as `jest`. Only the shown framework depends on it. Recommended: keep.

**Decided by the owner on 2027-01-01:** F11 makes the supertest link; a test file that F09 finds gets the role `test`; changed tests and changed helpers are reasons; an entity has a known test when a test reaches it directly or indirectly; mocks are ignored; the two new contract fields; all test files but only relevant links in the report.

# F08 — Scores and engine report

**Status:** Building <!-- Draft → Approved → Planned → Building → Verified → Shipped -->
Approved: spec, dhruvrajsinh9765, 2026-12-31
Approved: plan, Bhaumik-05, 2026-12-31
Amended: AC6, 2026-12-31, Bhaumik-05, to be approved with the pull request. The old wording could not happen: an entity at distance 3 needs two others on its path, which count too. No counting rule changed.
**Requirements:** FR-22. Touches NFR-02, NFR-03, NFR-04, NFR-06.
**Depends on:** F06 (Shipped), F07 (Shipped). Needs decision [0006](../../decisions/0006-scoring-counting-rules.md) (Accepted on 2026-12-31 with this spec).
**Owner:** Bhaumik

## Goal

One call compares two revisions of a repository and returns an `AnalysisReport`: what changed, what it may affect, two scores with the factors behind them, and what the analysis could not do.

## In scope

- The structural impact score and the heuristic risk score, with every factor (FR-22, SRS §3.6)
- Detecting whether a changed entity is part of a dependency cycle
- Assembling the `AnalysisReport` from the results of F05, F06 and F07 (NFR-04, NFR-06)
- `runner analyze <path> --base <ref> --head <ref>`, which prints the report. F20 works on saved reports, and the CLI (F21) comes later.
- The contract changes below: task T1, in one small pull request of its own

## Out of scope

- Finding, mapping and ranking tests (F09). Until it ships, the report says so.
- The 25 features and the change category (F12), ML and Gemini results
- Links of styles (F10), and of Express, HTTP and MongoDB (F11). Their rules are tested here on hand-written graphs.
- Storing or showing a report (F17, F20, F21), and tuning the weights (SRS §8.2)

## Behaviour

### Input and output

The input is a repository path, a base ref, a head ref and, optionally, F07's limits. The engine runs `compareRevisions` (F06) and `analyzeImpact` (F07), and returns an `AnalysisReport`. Scoring and assembly work in memory and read no source text. An error of any stage, such as `NO_MERGE_BASE` (F02) or `INVALID_LIMIT` (F07), is passed on, and there is no report.

### Terms

- A **changed entity** is an entry of `changedEntities` where impact starts (F07). So a file that was only renamed is none, and when another change affects it, it is a counted entity.
- A **counted entity** is an entry of F07's combined list `affected` that is not a changed entity in either revision. Each counts once, although it can be an impact in both revisions.
- Both use F06's matching of base and head.
- These counting rules are for the scores only. F12 decides how the ML features F13 to F16 and F19 count.

### Factors (SRS §3.6, decision 0006)

Every factor is min(value ÷ divisor, 1) × maximum, and at least 0. The maximum is the SRS weight × 100.

| `score` | `code` | `value` | Divisor | `maximum` |
| --- | --- | --- | --- | --- |
| `structural-impact` | `AFFECTED_ENTITIES` | Number of counted entities | 50 | 35 |
| `structural-impact` | `DIRECT_DEPENDENTS` | See below | 20 | 25 |
| `structural-impact` | `IMPACT_DISTANCE` | Largest `distance` of a counted entity in either revision | 6 | 20 |
| `structural-impact` | `LAYERS_REACHED` | How many of `client`, `server` and `shared` occur among the changed and the counted entities | 3 | 20 |
| `heuristic-risk` | `STRUCTURAL_IMPACT` | The structural impact score | 100 | 50 |
| `heuristic-risk` | `CHANGED_INTERFACES` | Changed entities with the detail kind `signature`, `route` or `schema`, each once | 5 | 20 |
| `heuristic-risk` | `ADDED_COMPLEXITY` | Sum of `complexityChange` over the changed entities | 10 | 20 |
| `heuristic-risk` | `DEPENDENCY_CYCLE` | 1 or 0, see below | 1 | 10 |

- **`value` is the measured number, before any cap:** 80 affected entities show 80, with 35 points. The complexity can be negative; its contribution is then 0.
- **Direct dependents.** For one changed entity: the distinct counted entities with an eligible edge (SRS §3.3) to it, in a revision where impact starts from it. Dependents in base and head are joined, so one that exists in both counts once. The value is the largest number for any one changed entity.
- **Layers.** An entity has the layer it has in head, or in base when there is no head side. `test` and `unclassified` do not count.
- **Interfaces.** A changed schema is 1, however many fields changed. An edited route path is 2, because F06 reports a deleted and an added endpoint. An added or deleted function has no `signature` and is not counted.
- **Test files.** Changed entities with the layer `test` do not count for `CHANGED_INTERFACES` and `ADDED_COMPLEXITY`.
- **Cycle.** 1 when a changed entity can reach itself through eligible edges by way of at least one other entity, within one revision where impact starts from it. Inferred edges count. A function that only calls itself is not in a cycle, and links of base and head are never joined.

All eight factors are always listed, in the order of the table, also at 0 (FR-22 "every contributing factor").

### Rounding

Each contribution is rounded to two decimals, halves up. It is calculated in whole hundredths of a point, so that the same input gives the same bytes. A score is the sum of its rounded contributions, so the points shown always add up to it. `STRUCTURAL_IMPACT` uses the rounded structural score.

### Scores and limitations (FR-22)

Unresolved references, limits and other limitations never change a score. They are listed beside it. Scores are calculated from what was found, so with a truncated result they can be too low; the limitation tells the reader.

The weights and divisors are kept in one file. A change to one of them, or to a counting rule, raises `ENGINE_VERSION`.

### The report

| Field | Value |
| --- | --- |
| `requestedBaseSha`, `effectiveBaseSha`, `headSha` | From F02. The effective base is the merge base. |
| `engineVersion` | `ENGINE_VERSION` |
| `changedEntities`, `impacts` | Those of F06 and F07. F08 sorts them itself, in the order that F06 and F07 define, whatever the order of its input. |
| `unresolvedReferences` | **All of the head index**, without `expression`. F08 sorts them and their candidates itself in the order of F05, before `expression` is dropped. Those of base are not listed; F07's `POSSIBLE_DEPENDENTS_NOT_FOLLOWED` covers both revisions. |
| `baseEntities`, `headEntities` | See "Entities" |
| `testFiles`, `testMappings`, `testRecommendations` | Empty until F09 ships, with the limitation `TESTS_NOT_ANALYZED` |
| `structuralImpactScore`, `heuristicRiskScore`, `scoreFactors` | See above |
| `limitations` | See "Limitations" |

**Entities.** `baseEntities` and `headEntities` hold every entity whose ID appears anywhere in the report, each in the list of its revision, and no other entity:

- both sides of the changed entities
- the affected entity, the causes and both ends of every path step of each impact
- the source and the candidates of each listed unresolved reference

Each list is sorted by ID. `signature` is left out (NFR-02). F05 does not check that a candidate exists in the index, though F04 gives only such ones. A candidate without an entity is left out of the reference, with one `DANGLING_DEPENDENCY` limitation for that reference, as F05 does for links.

**Limitations.** The list joins the diagnostics of both indexes and the limitations of F02's diff, F06 and F07. Each may have `revisions`:

| From | `revisions` |
| --- | --- |
| Diagnostics of an index | That revision. An entry with equal code, message, path and range in both is listed once, with `base` and `head`. |
| F07 | The revision it is about |
| F02's diff, F06, `TESTS_NOT_ANALYZED` | Absent: it is about the comparison |

Entries that are equal in every field are listed once. The order is that of F05's diagnostics; between entries that are equal there, absent `revisions` comes first, then `base`, then `head`.

**`TESTS_NOT_ANALYZED`** has no path. It says that test recommendation is not available yet, so an empty list does not mean that no tests are needed. F09 removes it.

### Contract changes

Task T1, both rows in one small pull request of its own, merged before the other tasks. Nothing makes or stores these shapes yet.

| Contract | Change |
| --- | --- |
| `ScoreFactor` | Becomes `score` (`structural-impact` or `heuristic-risk`), `code`, `value`, `contribution` and `maximum`. A contribution is between 0 and `maximum`. |
| `AnalysisReport.limitations` | Holds a new `ReportLimitation`, for the report only: a `Limitation` with an optional `revisions`, which is `['base']`, `['head']` or `['base', 'head']`. `Limitation` itself, and so the index, stays as it is. |

### The runner

`pnpm --silent runner analyze <path> --base <ref> --head <ref>` prints the report as JSON, in the format of `runner index`. The exit codes are those of SRS §2.2: 0 for success, 1 for a failed analysis and 2 for invalid arguments. Errors are written as `runner index` writes them.

### `mern-orders` (worked by hand)

`OrderSchema` is the only changed entity. Its complexity is not set, and it is in no cycle.

| Factor | Hand-written graph: value | Points | Real run until F10 and F11: value | Points |
| --- | --- | --- | --- | --- |
| `AFFECTED_ENTITIES` | 7 | 4.90 | 4 | 2.80 |
| `DIRECT_DEPENDENTS` | 1 (`Order`) | 1.25 | 1 (`Order`) | 1.25 |
| `IMPACT_DISTANCE` | 7 | 20.00 | 4 | 13.33 |
| `LAYERS_REACHED` | 2 (client, server) | 13.33 | 1 (server) | 6.67 |
| **Structural impact** | | **39.48** | | **24.05** |
| `STRUCTURAL_IMPACT` | 39.48 | 19.74 | 24.05 | 12.03 |
| `CHANGED_INTERFACES` | 1 (`schema`) | 4.00 | 0 | 0.00 |
| `ADDED_COMPLEXITY` | 0 | 0.00 | 0 | 0.00 |
| `DEPENDENCY_CYCLE` | 0 | 0.00 | 0 | 0.00 |
| **Heuristic risk** | | **23.74** | | **12.03** |

In the real run `OrderSchema` is a `variable` with the detail kind `declaration`, so no interface counts until F11 makes the `schema`. The report then has 1 changed entity, 8 impacts, 5 base and 5 head entities, no unresolved reference, and `TESTS_NOT_ANALYZED` as its only limitation.

## Changes to other specs

For those features, unless a row says otherwise.

| Where | Change |
| --- | --- |
| F07 | Its limitations are handed over with the revision that each is about. Only this engine-internal type changes, and F08 makes the change. |
| SRS §3.6 | The wording in decision 0006. Done on 2026-12-31. |
| `contracts.md`, class diagram | The new fields, with the contract pull request |
| F09 | Fills the three test lists and removes `TESTS_NOT_ANALYZED`. Updates AC2, AC18 and the text below the `mern-orders` table. The entities of its mappings are added by the rule in "Entities". |
| F10, F11 | Update the real run in "`mern-orders`". With both shipped it equals the hand-written graph. |
| F12 | Uses the same cycle rule for feature F20. Decides itself how F13 to F16 and F19 count. |
| F20, F21 | Show `value` beside the points. Say that the number of affected entities leaves out changed ones, so it can be lower than the list of impacts. |

## Edge cases

| Case | Expected result |
| --- | --- |
| Base equals head, or only comments and formatting changed | No changed entity and no impact. Both scores are 0 and all eight factors are listed. |
| Only a file of an unsupported type changed | Both scores are 0, with `CHANGE_NOT_FULLY_ANALYZED` |
| A change that nothing depends on, in one layer | Structural impact 6.67, from `LAYERS_REACHED` alone |
| Only test files changed, and no production code uses them | Structural impact 0 and heuristic risk 0 |
| A function moved to another file | Deleted and added. Its complexity adds up to 0. |
| A file that was only renamed, and imports a changed file | A counted entity, but not a changed one |
| No common commit, an unknown ref | The error of F02 and no report |

## Acceptance criteria

Each one can be checked by a test. Never renumber them. No row of SRS §3.5 names FR-22; AC1 covers the worked example of §3.4.

- **AC1** (FR-22, SRS §3.4) Given the hand-written `mern-orders` graphs with `OrderSchema` modified, then the eight factors and both scores are those of the left half of the table in "`mern-orders`".
- **AC2** (FR-22) Given the real `mern-orders` repository, then the factors and scores are those of the right half, and the report has the counts and the one limitation listed below the table.
- **AC3** (FR-22, SRS §3.6) Given a value below and at each divisor, and above it for the five factors that can exceed it (not `LAYERS_REACHED`, `STRUCTURAL_IMPACT` and `DEPENDENCY_CYCLE`), then the contribution is in proportion below it and the maximum at and above it. Given 80 counted entities, then `value` is 80 and the contribution is 35. Given every factor at or above its divisor, then both scores are exactly 100.
- **AC4** (FR-22, decision 0006, must not) Given 30 added functions that call each other in a chain and that nothing else uses, then `AFFECTED_ENTITIES`, `DIRECT_DEPENDENTS` and `IMPACT_DISTANCE` are 0, although the report lists their impacts. Given one unchanged function that calls the first of them, then the values are 1, 1 and 1. Given a file that was only renamed, that imports a changed file and that nothing imports, then the values are 1, 1 and 1. Given an edit to `render` of a class component that a page renders, then only the page counts, not the component.
- **AC5** (FR-22) Given a hand-written graph with a changed function and the unchanged callers `a` and `b` in base and `b` and `c` in head, then `DIRECT_DEPENDENTS` is 3. Given `a` and `c` as changed entities, then it is 1. A caller with two links to it counts once. A caller in a test file and one that was changed itself do not count. Given two changed functions with 2 and 3 callers of their own, then the value is 3.
- **AC6** (FR-22) Given an entity that is at distance 1 in base, and at distance 3 in head through two unchanged entities that are affected in head only, then `AFFECTED_ENTITIES` is 3, not 4, because it counts once, and `IMPACT_DISTANCE` is 3.
- **AC7** (FR-22, decision 0006) Given a changed shared function with a client and a server caller, then `LAYERS_REACHED` is 3. Given a changed client function that nothing uses, then it is 1. Given changed entities in the layers `test` and `unclassified` only, and nothing affected, then it is 0. Given a file that was only renamed, then it adds no layer.
- **AC8** (FR-22, decision 0006) Given two functions with a changed signature, a schema with three changed fields and a route with an edited path, then `CHANGED_INTERFACES` is 5. Given an edit to a body, an added and a deleted function, and a changed signature in a test file, then it is 0.
- **AC9** (FR-22) Given changed functions with +4 and −1, an added one with 3 and a deleted one with 2, then `ADDED_COMPLEXITY` is 4 and gives 8.00. Given a total of −3, then `value` is −3 and the contribution is 0. A changed function in a test file does not count. A function moved to another file adds 0.
- **AC10** (FR-22, decision 0006) Given two functions that call each other, of which one changed, then `DEPENDENCY_CYCLE` is 1. The same holds for a cycle of three with an inferred link, for one that exists in base only and for one in head only.
- **AC11** (FR-22, decision 0006, must not) Given a changed function that only calls itself, one that calls into a cycle without being part of it, a cycle that is closed only by a link from a test file, a link `a` → `b` in base only with `b` → `a` in head only, and a file in an import cycle that was only renamed, then `DEPENDENCY_CYCLE` is 0 in each case.
- **AC12** (FR-22) Given a chain of 20,000 functions that ends where it starts, of which one changed, then the report is made without an error and `DEPENDENCY_CYCLE` is 1.
- **AC13** (FR-22, NFR-04) Given a structural score of 24.05, then `STRUCTURAL_IMPACT` contributes 12.03. In every test of this list, the contributions of a score add up to it in whole hundredths, there are eight factors in the order of the table, and the report passes `AnalysisReportSchema`.
- **AC14** (FR-22, NFR-03, NFR-06) Given a comparison, and the same one with an unresolved reference and a diagnostic added to its indexes, then both scores and all factors are equal, and the report of the second lists both. Given an impact that is cut by F07's depth or entity limit, then the limitation is in the report beside the scores.
- **AC15** (NFR-06) Given a report with changes, impacts in both revisions and an unresolved reference with two candidates, then no ID that appears anywhere in the report, those of path steps, causes, callers and candidates included, is missing from `baseEntities` (base IDs) or `headEntities` (head IDs). An entity that the report does not refer to is in neither. The lists are sorted by ID. Given a candidate that has no entity in the index, then it is left out and `DANGLING_DEPENDENCY` is given.
- **AC16** (FR-22, NFR-06) Given a renamed file that a head file still imports by its old path, then the report lists that unresolved reference. Given an unresolved reference that exists in base only, then the report does not list it.
- **AC17** (NFR-06) Given a file with a syntax error in base only, one with the same error at the same place in both, a changed `package.json` and an impact cut in head only, then the first limitation has `revisions` `base`, the second is listed once with `base` and `head`, `CONFIG_CHANGED` has none and the limit has `head`.
- **AC18** (NFR-06) Given any comparison before F09 ships, then the three test lists are empty and there is one `TESTS_NOT_ANALYZED`, whose message says that test recommendation is not available.
- **AC19** (FR-22, NFR-06) Given base equal to head, and a comparison where only comments changed, then there is no changed entity and no impact, both scores are 0 and all eight factors are 0. Given an edit to a `.vue` file only, then the scores are 0 and `CHANGE_NOT_FULLY_ANALYZED` is in the report.
- **AC20** (NFR-02) Given a marker string in the comments, string literals that are not part of an entity's name, parameter defaults and unresolved expressions of changed and affected code, then it appears nowhere in the report, and no entity has a `signature`.
- **AC21** (NFR-04) Given two runs on the same revisions, then the reports are byte-identical as JSON. Given the same comparison with every input list in another order, then so is the report. Given a base branch with a commit that head lacks, then `requestedBaseSha` and `effectiveBaseSha` differ, and that commit's change is not in the report.
- **AC22** (FR-22, SRS §2.2) Given `runner analyze` on `mern-orders`, then it prints the report of AC2 and exits with 0. Given an unknown ref, or two revisions with no common commit, then it prints the code of the error and no report, and exits with 1. Given a missing `--base` or `--head`, then it exits with 2. Given a limit of 0, then the engine call fails with `INVALID_LIMIT`.
- **AC23** (FR-22, NFR-06) Given a factor with an unknown `score`, a negative contribution or one above its `maximum`, or a limitation whose `revisions` is empty, repeated or in another order, then the contract rejects it. Given a limitation without `revisions`, then it is accepted.

## Known limitations

- `STRUCTURAL_IMPACT` is half of the heuristic score, so a missed link lowers both scores.
- Callers edited in the same change do not count, so a large refactoring can get a low structural score. The report still lists them as impacts.
- An edited route path counts as two: one deleted and one added endpoint.
- A constructor that uses its own class, such as `Counter.count += 1` in `Counter`, counts as a cycle, because of the `member` links of decision 0005. The same holds for any method of a class component that uses its component.
- An added function counts its whole complexity, so many simple new functions reach the maximum of `ADDED_COMPLEXITY`.
- `CHANGED_INTERFACES` has no routes and schemas until F11 ships.
- One unresolved call with a common method name can list hundreds of candidates (F04 follow-ups), and each of them is then in `headEntities`. The size of a report is measured at G2.

## Open questions

None is BLOCKING.

1. **Decided by the approver on 2026-12-31:** decision [0006](../../decisions/0006-scoring-counting-rules.md) reads SRS §3.6 more narrowly than its words, above all "affected entities" and "schema fields". It was accepted with this spec, and SRS §3.6 has its wording.
2. **Decided by the owner on 2026-12-30:** three smaller readings in decision 0006. Added and deleted functions are no changed signatures, direct dependents of base and head are joined, and points are rounded before they are added.
3. Not blocking (G2): the size of a report on the two real projects, because of the candidate lists. Recommended: measure before F17 stores reports, and cap the candidates in the report only if needed.

**Decided by the owner on 2026-12-30:** the counting rules for affected entities, layers, interfaces, cycles and test files in decision 0006; the extended `ScoreFactor`; only the entities that the report refers to; all unresolved references of head; `revisions` on a limitation; the `DANGLING_DEPENDENCY` rule for a candidate without an entity; the same cycle rule for feature F20 (F12).

# F09 — Plan: test recommendation

## Approach

- **Finding runs inside the snapshot stage.** `readSnapshot` reads the modules of every script first, then calls `findTestFiles`, then gives the roles. The role is needed before parsing, because it becomes the layer. The result goes through `SnapshotResult.testFiles` and `IndexedRevision.testFiles`, and the limitations join the diagnostics of the index. The index contract does not change.
- **Linking walks forward from each test file**, breadth first over the graph of one revision, and goes on only through test code. All entities of the file start together, so links inside the file cost nothing. For each entity reached it keeps the best resolved chain and the best chain of any status, because a later inferred link can change which one wins. Parallel links between the same two entities are first reduced to one, in F07's order.
- **`recommendTests(input, impact)`** makes the mappings, ranks, reasons, `entitiesWithoutTests` and limitations. `assembleReport` calls it as it calls `scoreChanges`, so its signature stays. Entities are matched between base and head by the code that F07 uses, moved to a shared function.
- **Patterns of the analyzed repository never reach `RegExp`.** `picomatch`, the library of Jest 30 and Vitest 5, turns a glob into a regular expression. `@eslint-community/regexpp` parses that, or a `testRegex`, and a small state machine of ours matches it. It visits each state once for each character, and the size of all patterns together is limited, so none can be slow. The default patterns are our own constants and use `RegExp`.
- **Configurations are read with Tree-sitter**, as the source files are.

**Rejected:**

- `RegExp` behind a check of the pattern text. One wildcard after another is already slow: `**/*a*b*c*d*e*f*x` took 116 ms on a path of 121 characters, and Git paths can have 4,096. A check that is strict enough would also refuse the defaults of Jest.
- An own glob matcher. It would have to copy every special case of `picomatch`.
- Finding test files after the index is built. Their layer would then be wrong in F04, F07 and F08.

## Contract changes (T1, its own pull request; affects F16, F17, F20, F21)

- `AnalysisReport.entitiesWithoutTests`: a list of entity IDs, required
- `TestRecommendation.entityId`: required

The engine fills the new list with `[]` in the same pull request, because the report would not compile without it.

## Files

| Path | Change |
| --- | --- |
| `packages/contracts/src/report-types.ts` | The two fields |
| `documents/architecture/contracts.md`, `documents/uml/class-diagram/README.md` | The same two fields |
| `packages/engine/src/tests/find-test-files.ts` | New. Setups, framework of a file, patterns, `UNSUPPORTED_TEST_FRAMEWORK` |
| `packages/engine/src/tests/patterns.ts`, `globs.ts` | New. The state machine; what a list of patterns means in Jest and in Vitest |
| `packages/engine/src/tests/read-config.ts` | New. The keys of a configuration text, and whether all of it could be read |
| `packages/engine/src/tests/links.ts`, `recommend.ts`, `reason.ts` | New. Chains, mappings and ranks, the sentence |
| `packages/engine/src/git/snapshot.ts`, `roles.ts`, `manifests.ts`, `paths.ts` | F02's files. Order of the steps, rule 2, the dependencies and the `jest` key of each manifest, names of test configurations |
| `packages/engine/src/pipelines/stages.ts`, `run-indexing.ts`, `assemble-report.ts` | `testFiles`; the lists and limitations of the report |
| `packages/engine/src/change/match.ts`, `impact/affected.ts` | The shared matching of base and head |
| `packages/engine/src/version.ts` | 0.3.0 in T2, where roles can first change |
| `packages/engine/package.json` | `picomatch`, `@eslint-community/regexpp` and, for development, `@types/picomatch`. All are MIT. |
| Tests that build a snapshot or a revision by hand | `testFiles: []` |
| F02 and F08 specs, M06 design, `CLAUDE.md` | The rows of "Changes to other specs" |

## Before T1

Merge the approved spec and this plan to `main`. T1 follows as its own pull request, and the other tasks start after it is merged.

## Tasks

Engine tests are in `packages/engine/test/tests/` unless a path is given.

- [x] **T1** Contract change. Test: `packages/contracts/test/report-types.test.ts`. Covers: AC23
- [x] **T2** Find test files by setup, import and default patterns; the role `test`; `testFiles` in the report. Test: `find-test-files.test.ts`, `packages/engine/test/git/roles.test.ts`. Covers: AC3, AC4, AC8 (role)
- [x] **T3** Links, mappings, ranks, reasons, `entitiesWithoutTests` and the two explanations of an empty list, so that `mern-orders` runs end to end. `TESTS_NOT_ANALYZED` goes, with the F08 tests and spec rows that name it. Test: `mern-orders.test.ts`, `empty.test.ts`, `apps/runner/test/analyze.test.ts`. Covers: AC1, AC2, AC18
- [x] **T4** Every kind of link, chains through helpers, and links that must not exist. Test: `links.test.ts`. Covers: AC8 (recommended, no impact, no score), AC9, AC10, AC11
- [x] **T5** Changed tests and helpers, and the order of reasons and tests. Test: `ranking.test.ts`. Covers: AC12, AC13
- [x] **T6** Base and head: deleted code, renamed and deleted tests, one mapping for both, entities judged by base. Test: `revisions.test.ts`, `without-tests.test.ts`. Covers: AC14, AC15, AC16
- [x] **T7** `POSSIBLE_TESTS_NOT_FOLLOWED`, and tests that could not be read fully. Test: `not-followed.test.ts`, `incomplete.test.ts`. Covers: AC17, AC19
- [x] **T8** The pattern matcher, compared with `picomatch` and `RegExp` on seeded random patterns. Test: `patterns.test.ts`. Covers: AC5 (meaning of patterns), AC7 (slow patterns)
- [x] **T9** Reading configurations and using their patterns. Test: `read-config.test.ts`, `configured.test.ts`, `safety.test.ts`. Covers: AC5, AC6, AC7
- [x] **T10** What holds for every report: entities, no source text, same bytes in any order, scores without tests. Then the F02 spec, M06 and `CLAUDE.md`. Test: `packages/engine/test/report/determinism.test.ts`, `no-source.test.ts`, `scores.test.ts`. Covers: AC20, AC21, AC22

Between T2 and T9 a configuration is ignored without a limitation. This holds only on the feature branch.

## Choices that fill gaps in the spec (approving the plan approves them)

- **Repetition inside repetition** is refused in `testRegex` and `testPathIgnorePatterns`, as AC7 asks, but not in a glob. Real projects copy `**/+(*.)+(spec|test).+(ts|js)?(x)` from the documentation of their tools, and our matcher is not slow on it.
- Also refused, each from its text alone: lookbehind, a back reference, and patterns of a size of more than 5,000, such as `((a{50}){50}){50}`. Changed by the verification: the size counts the ways between states, not the states, and all configurations of one folder share it.
- `as`, `satisfies`, a type annotation and parentheses around the exported object are read through, because they do nothing when run.
- A Vitest pattern that starts with `../` is treated like a `dir` that leads out of the folder: `TEST_CONFIG_NOT_READ`.
- A configuration that F02 skipped as oversized or over the file limit gives `TEST_CONFIG_NOT_READ`. One in `node_modules` or build output, or one that is a symlink, does not exist for F09.
- As in Jest and Vitest, `[!a]` means "not a" only in Vitest, and a Vitest `exclude` that matches a folder excludes everything in it.
- When two chains are equal in every step of the spec, the smaller source ID decides.
- A mapping whose link has no range takes the range of its source. Only hand-written graphs have such links.
- No decision record: all of this is inside the engine and can be changed later. The supertest decision (open question 1) is recorded with the F11 spec.

## Experiments (throwaway, outside the repository, 2027-01-01)

| Question | Result |
| --- | --- |
| Does our reading of patterns choose the files that the tools choose? | Yes, for 25 files: 16 of 16 configurations with `jest --listTests` (30.5.2), and 12 of 12 with `vitest list --filesOnly` (5.1.2) |
| Is the matcher equal to the libraries? | No difference in 440,000 comparisons with `picomatch`, 120,000 with `RegExp`, and 1,500 random Vitest pattern lists with `tinyglobby` |
| Is it fast enough? | At most 70 ms for any pattern tried on a path of 4,096 characters. The verification found slower ones; see `follow-ups.md`. 10,000 files with the defaults of Jest: 1.3 s, which `RegExp` avoids for the defaults. |
| Would a strict rule against nested repetition do for globs? | No. It refused two common globs, so globs are exempt. |
| Which links does F04 give in test files? | Those that AC9 and AC11 expect: `IMPORTS`, `CALLS`, and `REFERENCES` with the rule `jsx` or `reference`, each with its range. Calls inside `test(…)` belong to the file. |
| Real `mern-orders` | As in the spec: `app.ts`, own distance 4, one link, `resolved`, no entity without a test |
| A real project: VRMS, 40 commits, 34 test files | 121 mappings in both revisions, 27 tests recommended. Linking took 19 ms of 19 s. |
| A large project: GrowthBook, 1,183 test files | The run was stopped after 175 s, with two other runs beside it. Measured by the verification: at most 1,609 mappings, 0.5 MB. See `follow-ups.md`. |

Of the configurations looked at in GrowthBook, LibreChat and VRMS (at most eight in each), two hold a spread and give `TEST_CONFIG_NOT_READ`. The pattern keys of the others are in forms that the spec reads.

## Riskiest assumption

**That `testMappings` stays small enough in a large project.** There is one mapping for each test and relevant entity. 1,000 tests that share a helper which uses 100 affected entities would give 100,000 mappings. The largest project measured has 34 test files. If it is wrong, the mappings need a limit with a count, which changes the contract. So measure GrowthBook right after T3, and the size of the report at G2 before F17 stores reports.

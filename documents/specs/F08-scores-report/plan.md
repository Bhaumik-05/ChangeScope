# F08 — Plan: scores and engine report

## Approach

- `analyzeRevisions(path, base, head, limits?)` runs `compareRevisions` (F06), `analyzeImpact` (F07), scoring and assembly, and returns an `AnalysisReport`. Scoring and assembly are synchronous and read no source text.
- `score/` holds the rules: weights and divisors in one file, whole-number rounding in hundredths, the eight factors, and the cycle check. `pipelines/` holds the report assembly, next to `assembleIndex`.
- The changed entities where impact starts come from F07's own rule, exported from `impact/`, so scores and impacts cannot disagree. Counted entities are F07's `affected` minus any with a base or head ID among them.
- A cycle is a strongly connected group of at least two entities, found by one non-recursive walk per revision. F12 reuses this function.
- The report goes through `AnalysisReportSchema`, which checks it and fixes the key order. A mismatch fails with `INVALID_STAGE_OUTPUT`, as in F05.
- **Rejected:** decimal arithmetic with `toFixed`, which gave another result than exact halves-up in 2,412 of about 10,000 cases; and a search from each changed entity for cycles, which can cost the whole graph every time.

## Contract changes (T1, its own pull request; affects F09, F17, F20, F21)

- `ScoreFactor` becomes `score`, `code`, `value`, `contribution`, `maximum`, with 0 ≤ contribution ≤ maximum.
- New `ReportLimitation`: a `Limitation` with optional `revisions`. `AnalysisReport.limitations` uses it. `Limitation` and the index stay as they are.

## Files

- `packages/contracts/src/report-types.ts`, `documents/architecture/contracts.md`: the changes above, with the class diagram wherever it is kept
- `packages/engine/src/score/`: new `weights.ts`, `points.ts`, `factors.ts`, `cycle.ts`
- `packages/engine/src/pipelines/`: new `assemble-report.ts`, `analyze-revisions.ts`
- `packages/engine/src/impact/`: limitations carry `revisions`; the start rule is exported
- `packages/engine/src/order.ts`: takes over the existing orders of changed entities and unresolved references from F06 and F05
- `apps/runner/src/main.ts`: `analyze`; `packages/engine/src/index.ts` exports; `CLAUDE.md` layout and commands

## Before T1

- Merge the approved spec, this plan, decision 0006 and the SRS §3.6 wording to `main`. They are separate commits on this branch.

## Tasks

Engine tests are in `packages/engine/test/score/` (T3, T6, T7) and `packages/engine/test/report/` (T4, T8 to T10).

- [x] **T1** Contract change. Test: `packages/contracts/test/report-types.test.ts`. Covers: AC23
- [x] **T2** F07 limitations carry their revision. Test: `packages/engine/test/impact/limits.test.ts`, `unfollowed.test.ts`. Covers: AC17 (F07 part)
- [x] **T3** Weights, rounding and all eight factors, on the hand-written `mern-orders`. Test: `factors.test.ts`. Covers: AC1, AC3
- [x] **T4** `assembleReport` and `analyzeRevisions`: the real `mern-orders` runs end to end. The checks of AC13 go in a helper that every later test uses. Test: `mern-orders.test.ts`. Covers: AC2, AC13, AC18
- [x] **T5** `runner analyze` with its exit codes; the limit of 0 is tested on the engine call. Test: `apps/runner/test/analyze.test.ts`. Covers: AC22
- [x] **T6** Counting rules, by hand and through Git: changed callers, renames, class components, layers, interfaces, complexity. Test: `counting.test.ts`. Covers: AC4, AC5, AC6, AC7, AC8, AC9
- [x] **T7** Cycles, with seeded random graphs against brute force and the chain of 20,000. Test: `cycle.test.ts`. Covers: AC10, AC11, AC12
- [x] **T8** Entities and unresolved references, with the missing candidate. Test: `entities.test.ts`. Covers: AC15, AC16
- [ ] **T9** Joined limitations, and scores that they do not change. Test: `limitations.test.ts`. Covers: AC14, AC17
- [ ] **T10** Empty and unsupported changes, no source text, same bytes in any order; `CLAUDE.md`. Test: `determinism.test.ts`, `no-source.test.ts`. Covers: AC19, AC20, AC21

## Choices that fill gaps in the spec (approving the plan approves them)

- `DANGLING_DEPENDENCY` for a missing candidate has `revisions` `head`, the path of the source and the range of the reference.
- Unresolved references that tie in F05's order are then sorted by reason and candidates. Otherwise the input order could show in the report.
- `ENGINE_VERSION` stays 0.2.1: the index does not change, and no earlier version made a report.
- No new decision record: 0006 covers the costly choices.

## Experiments (throwaway prototype in a clone, 2026-12-31)

- Both halves of the `mern-orders` table came out exactly: 39.48 and 23.74 by hand, 24.05 and 12.03 on the real run, with 1 change, 8 impacts, and 5 base and 5 head entities. `TESTS_NOT_ANALYZED` was not in the prototype.
- Rounding matched exact integer arithmetic for every value of all eight factors, and every result prints with at most two decimals.
- The cycle check matched brute force on 20,000 random graphs.
- A ring of 20,000 functions: about 1.1 s in all, 0.14 s of it scoring. 22,000 entities with 10,000 impacts: about 2.7 s, 0.45 s of it scoring, and a 12 MB report.
- A marker in comments, strings, defaults and an unresolved call did not reach the report.
- Repeated after merging the F04 repair for functions declared twice (`ENGINE_VERSION` 0.2.1): the `mern-orders` numbers and the marker check are the same. Uses of such a function are now unresolved references, so they appear in the report with their candidates.

## Riskiest assumption

**That reports stay small enough with every candidate of every unresolved reference.** One unresolved `x.save()` in a project with 300 `save` methods put 302 entities in `headEntities`. This was not measured on a real project. If it is wrong, candidates need a cap with a count, which changes the contract, so measure at G2 and decide before F17 stores reports.

# F07 — Plan

## Approach

`analyzeImpact(comparison, limits?)` in a new folder `packages/engine/src/impact/` takes the result of `compareRevisions` and returns `impacts`, `affected` and `limitations`. It is synchronous and works on two graphs from `buildGraph`. `compareRevisions` stays as it is; F08 calls the two one after the other.

For each revision:

1. **Distances.** One breadth-first walk from all starts at once, against the links, gives every entity its nearest start and its nearest other one. So a start also gets its distance to another change. Links from test files are left out.
2. **Cut.** The walk itself has no limit. The result is sorted by distance and ID and then cut at the depth and the entity limit. What was cut is therefore known, and `truncated` needs no guess.
3. **Paths.** Only for what is kept, the path and causes are built from those of the neighbours one step nearer. For a start, they are looked for from it, only along the shortest paths to the nearest other starts.

Changed by verification on 2026-12-30: paths were made before the cut, and each start had a walk of its own over all that it uses. Both were too slow on large graphs. The results are the same.

After both revisions: the limitations for callers that could not be followed, and the combined list, which pairs entities with F06's `matchEntities`.

**The `member` links** are made in `resolve/resolve-scripts.ts`, where F04 already walks each file with the TypeScript syntax tree. A class and its members are joined to their entities by position, with the existing `entityJoin`.

**Rejected:**

- *One walk per changed entity.* Simple and gives all causes, but costs the whole graph for each changed entity.
- *Stopping the walk at the limits.* Whether an entity just past the limit is really left out, or is only the changed entity itself again, would need a second rule.
- *Using `neighbours` of F05.* It starts at one entity, keeps no path and lowers every request to 300 nodes.
- *Finding a class's methods by nested ranges, as F06 does for `member`.* Ranges cannot tell a constructor from a static method named `constructor`.

No new decision record: everything is engine-internal except the links, which are in [0005](../../decisions/0005-class-member-links.md).

## Experiments

Run on 2026-12-30 in a clone outside the repository, on Windows.

| Checked | Result |
| --- | --- |
| The trace against a brute-force search of all paths, on 20,000 random graphs of 3 to 8 entities with cycles, inferred links and test files | Distances, paths, tie-breaks and causes are equal for all 41,485 impacts, 13,463 of them changed entities |
| Time on 22,000 entities and 60,000 links, with 50 to 5,000 changed | About 0.2 s |
| 100,000 entities, 400,000 links, 5,000 changed | 1.8 s |
| A made-up worst case: 3,000 changed entities at the end of a chain of 3,000 | 3.5 s |
| **500 changed files behind one barrel file that 5,000 others import** | **0.15 s, but `causedBy` holds 500 IDs in each impact, and the JSON is 235 MB.** With 50 changed files it is 26 MB. See "Riskiest assumption" |
| Real `mern-orders` through Git | Exactly the four rows of the spec in each revision |
| `member` links: constructor, getter and setter, static, private and arrow-function members, a class nested in a method, two classes of one name, default export, decorators, byte order mark | Each links only to its own methods |
| An ordinary class with constructor overloads, `'constructor'() {}`, and `static constructor() {}` | The implementation and the quoted form are linked, the static method is not |
| `memo(class extends Component { … })` with no name | No link: F03 makes no entity for the class. See "Choices" |
| All tests with the `member` links added | The two tests that 0005 names fail, as expected. `large-diff.test.ts` also failed once inside Git and passed when run alone; it does not touch the resolver |
| A changed helper, a changed `render` and a changed constructor, through Git | As AC18 says |

## Choices that fill gaps in the spec

Approving the plan approves these.

| Topic | Choice |
| --- | --- |
| A class with no entity, such as an unnamed one inside `memo(…)` | No `member` link. Goes to the F04 spec's known limitations |
| Pairs in `affected` | From the two indexes as they are. F06 reads a file again when a rename changes its grammar. In such a file, entities that share a name can be paired differently here than in `changedEntities` |
| Limits given by the caller | Each is a whole number of at least 1, and may be above the default. Anything else fails with `INVALID_LIMIT` |
| A link from an entity to itself | Ignored |

## Files

Paths are under `packages/engine/` unless they start elsewhere.

| Path | Change |
| --- | --- |
| `packages/contracts/src/report-types.ts` | The comment on `causedBy` |
| `src/resolve/resolve-scripts.ts` | `member` links |
| `src/version.ts` | `0.2.0` |
| `src/change/detect-changes.ts` | A comment that says nothing links a class component to its methods |
| `src/impact/types.ts` | New: input, output, limits and codes |
| `src/impact/trace.ts` | New: distances, paths and causes in one graph |
| `src/impact/limits.ts` | New: the cut, `truncated` and its limitations |
| `src/impact/unfollowed.ts` | New: `POSSIBLE_DEPENDENTS_NOT_FOLLOWED` |
| `src/impact/affected.ts` | New: the combined list |
| `src/impact/analyze-impact.ts` | New: `analyzeImpact`, with where impact starts |
| `src/index.ts` | Exports `analyzeImpact` and its types |
| `test/impact/` | New tests, and `helpers.ts`, which builds a comparison from a few hand-written lines of links |
| `test/resolve/members.test.ts` | New. `jsx.test.ts` and `calls.test.ts` get the new rows |
| `CLAUDE.md` | Layout row for `impact/` |

## Contract changes

**One comment, no change of shape.** `Impact.causedBy` holds "IDs, in this revision, of the nearest changed entities that cause it" instead of keys. Nothing makes or reads the field yet. F08, F09, F20 and F21 will. It is T1, in a pull request of its own.

## Tasks

Each task fits in one session and one commit, and leaves the build passing. Test paths are under `packages/engine/test/impact/` unless they say otherwise.

T1 and T2 are **separate pull requests**, merged before the rest of F07 is. Both need the SRS and spec changes of this branch, so these documents are merged to `main` first. T3 to T8 need neither; T9 needs T2.

- [x] **T1** Contract: the comment on `causedBy`, and the sample in the test uses an ID. Test: `packages/contracts/test/report-types.test.ts`. Covers: AC11 (meaning of the field)
- [x] **T2** F04: `member` links, `ENGINE_VERSION` 0.2.0, the two existing tests, the known limitation for unnamed classes. Test: `packages/engine/test/resolve/members.test.ts`. Covers: F04 AC17; needed by AC18
- [x] **T3** `analyzeImpact` end to end: starts, both graphs apart, test files left out, distance, one shortest path, sorting. Runs on the real `mern-orders` and on the hand-written one. Test: `mern-orders.test.ts`. Covers: AC1, AC2
- [x] **T4** Which path and which causes: fewest inferred links, tie-breaks, `causedBy`, changed entities as impacts, cycles. Also compares 2,000 seeded random graphs with a brute-force search. Test: `paths.test.ts`. Covers: AC5, AC10, AC11, AC12
- [x] **T5** The remaining SRS §3.5 rows and where impact starts: files, renames, fallbacks, broken callers. Test: `starts.test.ts`, `srs-rows.test.ts`. Covers: AC3, AC4, AC6, AC7, AC8, AC13, AC14, AC20
- [x] **T6** Limits, `truncated` and the two limit limitations. Test: `limits.test.ts`. Covers: AC15, AC16, AC17
- [x] **T7** `POSSIBLE_DEPENDENTS_NOT_FOLLOWED`. Test: `unfollowed.test.ts`. Covers: AC9
- [x] **T8** The combined list, renames included. Test: `affected.test.ts`. Covers: AC19
- [x] **T9** Class components and constructors through Git. Test: `class-members.test.ts`. Covers: AC18
- [x] **T10** Every input list in another order gives the same bytes; no source text in the output; layout row in `CLAUDE.md`. Test: `determinism.test.ts`. Covers: AC21

Coverage: AC1 T3; AC2 T3; AC3 T5; AC4 T5; AC5 T4; AC6 T5; AC7 T5; AC8 T5; AC9 T7; AC10 T4; AC11 T1, T4; AC12 T4; AC13 T5; AC14 T5; AC15 T6; AC16 T6; AC17 T6; AC18 T2, T9; AC19 T8; AC20 T5; AC21 T10.

## Notes on testing

- The helper checks every path of every test: each step continues the one before, the number of steps is the distance, and all IDs carry the SHA of the revision (AC5).
- AC1, AC7, AC8, AC9 (endpoints) and the limits use hand-written graphs. The others go through Git with F06's `compareFiles`.
- The brute-force search in T4 follows the definitions of the spec and shares no code with the engine. The other expected results are written by hand.

## Riskiest assumption

**That the number of nearest causes stays small in real changes.** The spec lists all of them, and an impact through a barrel file has one for each changed file behind it. In the made-up case with 500 changed files the list alone makes a report of 235 MB. Commits in the dataset have at most 50 supported files (SRS §4.6), which gave 26 MB in the worst case; a large pull request in the hosted application has no such bound.

F07 follows the spec. The size is measured at G2 on the two real projects, together with the noise of import-only edits. If it is a problem, the likely fix is a cap on `causedBy` with a count of the rest, which changes the contract, so it should be decided before F17 stores reports.

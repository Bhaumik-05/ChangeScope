# F06 — Plan

## Approach

`detectChanges({ base, head, diff })` in `packages/engine/src/change/` takes what the earlier stages return and gives `changedEntities` and `limitations`. `compareRevisions` returns the evidence beside them, through `pairedEvidence`, so that source text stays out of the result used for reports. `detectChanges` and `pairedEvidence` are asynchronous only because loading the grammars is.

1. **Match** every entity of the two indexes by translated path, kind and qualified name, and pair those that share a name. Hashes, `exported` and the diff decide what is added, modified or deleted.
2. **Explain** only what is modified. The texts of those files are parsed again, and F03's `contentHash` is run over parts of each declaration: its parameters, its body without JSX, its JSX, and so on. A part whose hash differs gives a detail kind. Comments, layout and quotes are therefore ignored exactly as in F03, with no second set of rules.
3. **Correct** for what could not be read: the rules for broken and not analyzed files decide which findings are kept, and add the fallback reason and the limitation.

**Hand-over (F05).** `runStages` runs the stages and returns an `IndexedRevision`: the index, the `ParsedFile` records and the texts. `runIndexing` returns its index only, so `indexRepository` and the runner stay as they are. A new `compareRevisions(repositoryPath, baseRef, headRef)` joins `resolveRevisions`, two indexed revisions, `readDiff` and `detectChanges`. F07 and F08 continue from its result.

**Where the parsing lives.** Everything that reads syntax nodes stays in `parse/`, in a new `parts.ts`. `change/` sees only strings and hashes. The start of `parseFile` (byte order mark, hidden CSS, repairs, freeing the tree) moves to a shared `withTree`, so the second parse cannot differ from the first.

**Rejected:**

- *Recording the part hashes in F03 while indexing.* It costs time for every entity of both revisions, while only modified ones need it, and it widens the output of a shipped feature.
- *Comparing texts or diff hunks.* Layout and comments would count as changes, and a hunk does not say which part of a function it is in.

No decision record: everything is engine-internal and can be changed without touching a contract or stored data.

## Experiments

Run on 2026-12-28 outside the repository, with the engine's own parser, hasher and stages, on Windows with Node 24.12.

| Checked | Result |
| --- | --- |
| Detail kinds from hashes of parts: 44 single edits in one language, covering most of the "Detail kinds" and "Exports" tables | 42 as the spec says. The other two are the next two rows |
| `@d class A` becomes `@d export class A` | A false `declaration`: the grammar puts the decorator in another node. The part hash has to take decorators out of the class first |
| A default is added to a parameter | `signature` and also `body`. See "Choices" |
| JSX in parentheses, `return (<p/>)` | The hasher drops parentheses after it applies the excluded nodes, so the parentheses have to be excluded with the JSX. Then adding them changes nothing |
| **A file is renamed from `.js` to `.ts` and nothing is edited** | **The hashes of functions with parameters, of their methods and of classes differ**, because the two grammars build different trees. Compared by the stored hashes, unedited code is reported as modified, against SRS §3.5. The same holds for `.js` to `.tsx`; `.ts` to `.tsx` is not affected |
| The same, with the base text parsed by the grammar of head | All hashes are equal |
| Syntax error inside one function | That function is missing; the others keep their entities, and an edited one has another hash |
| Export list or `module.exports` left unclosed | `PARSE_ERROR`; the functions keep their entities |
| A rendered component that is broken in head | Its `RENDERS` link is missing in head, as the spec expects |
| A component's own file nested about 600 levels deep | F03 reads it and F04 leaves it out, so its links are missing although the component is intact. See "Choices" |
| A `package.json` that grew past 1 MB | The `package` entity disappears although the folder is still a package. See "Choices" |
| `mern-orders` through Git, both revisions | Only `OrderSchema` differs, lines 3–11 and 3–12. About 2 s in all |

Not tried: masking script and stylesheet addresses in the document hash, and the order of CSS rules. Both are small changes to code that exists.

## Choices that fill gaps in the spec

Approving the plan approves these.

| Topic | Choice |
| --- | --- |
| Rename that changes the grammar | Both texts are parsed by one grammar that reads both without an error, trying that of head, that of base, then TSX, and those hashes decide what changed. If none does, the stored hashes are used, so unedited code can be reported as modified |
| Missing `RENDERS` link of a component whose **own** file is broken on that side | Does not count for `component-use`. The spec says so only for the target's file |
| Package missing on one side, while its `package.json` exists there but was not read | Not reported as added or deleted. The index already has `FILE_TOO_LARGE` |
| Default added or removed | `signature` alone. The values of defaults are compared only when both sides have the same number of them |
| `export default` added to a class, variable or type that was not exported | `exports` alone, like `export` |
| `export class A` becomes `class A` with `export { A }` | `A` is `modified` with no detail kind, as the table says for an `export` keyword; the file has `exports` |
| Import and export records | Compared as a list whose order does not count. The order of names inside one import does |
| `export = x` | An export statement |
| A component that is a function on one side and a class on the other | `declaration`, with `component-use` if it applies |
| A method of an ordinary class written inside a class component | Gives no `member`: the innermost class around it is not the component |
| `rule-order` in a stylesheet that is broken but whose hashes are all equal | Reported, with no fallback reason |
| Evidence of a `package` | Empty text: its range is empty |

## Files

| Path | Change |
| --- | --- |
| `packages/engine/src/pipelines/stages.ts` | `IndexedRevision` |
| `packages/engine/src/pipelines/run-indexing.ts` | `runStages`; `runIndexing` returns its index |
| `packages/engine/src/pipelines/index-repository.ts` | `indexRevision` beside `indexRepository` |
| `packages/engine/src/pipelines/compare-revisions.ts` | New: `compareRevisions` |
| `packages/engine/src/order.ts` | New: the comparisons and the limitation order of `assemble-index.ts`, moved so that both use them |
| `packages/engine/src/parse/with-tree.ts` | New: the start of `parseFile`, moved |
| `packages/engine/src/parse/parts.ts` | New: the hashes of the parts of each declaration and of a file |
| `packages/engine/src/parse/positions.ts` | The text at a range, moved from `resolve/resolve-scripts.ts` |
| `packages/engine/src/parse/css.ts`, `html.ts` | The texts of the rules of a selector; the document hash without addresses |
| `packages/engine/src/change/types.ts` | New: input, output, detail kinds and codes |
| `packages/engine/src/change/match.ts` | New: path translation, pairing |
| `packages/engine/src/change/same-grammar.ts` | New: the hashes and records of a renamed file whose grammar changed, read again by one grammar |
| `packages/engine/src/change/details.ts` | New: detail kinds of entities and files |
| `packages/engine/src/change/components.ts` | New: `component-use`, `member` |
| `packages/engine/src/change/styles.ts` | New: `rule-order` |
| `packages/engine/src/change/incomplete.ts` | New: state of each file, fallback reasons, limitation |
| `packages/engine/src/change/evidence.ts` | New: paired texts |
| `packages/engine/src/change/detect-changes.ts` | New: `detectChanges` |
| `packages/engine/src/index.ts` | Exports `detectChanges`, `compareRevisions`, `indexRevision` and their types |
| `packages/engine/test/change/` | New tests and `helpers.ts`, which commits two sets of files with `createRepo` and compares them |
| `CLAUDE.md` | Layout row for `change/` |

The outputs of F03, F04 and F05 do not change. Their tests must pass unedited.

## Contract changes

None. `ChangedEntity` and `Limitation` are used as they are.

## Tasks

Each task fits in one session and one commit, and leaves the build passing. Test paths are under `packages/engine/test/change/`.

- [x] **T1** `runStages`, `indexRevision`, `order.ts`, and `compareRevisions` with a first `detectChanges`: entities matched by path, kind and name; added, modified and deleted with IDs and ranges; sorted; no detail kinds yet. Runs end to end on `mern-orders`. Test: `compare-revisions.test.ts`. Covers: AC1, AC4, AC21 (base equal to head)
- [x] **T2** Matching in full: renamed paths, files by path alone, packages by folder, entities that share a name, and `complexityChange`. Test: `match.test.ts`. Covers: AC7, AC8, AC18, AC2 (IDs)
- [x] **T3** `withTree` and `parts.ts` for entities: `signature`, `body`, `markup`, `declaration` and `exports`, decorators included. Test: `entity-details.test.ts`, `mern-orders.test.ts`. Covers: AC9 (entities), AC22
- [x] **T4** Files and documents: `imports`, `exports`, `body`, `renamed`, `markup`, `resource-links`. Test: `file-details.test.ts`. Covers: AC3, AC6, AC9 (files), AC11
- [x] **T5** Renames, including those that change the grammar. Test: `rename.test.ts`, with a `.js` file with JSX renamed to `.tsx` and a rename where no grammar reads both texts. Covers: AC2, AC23, and an unedited `.js` file renamed to `.ts` gives exactly `renamed`
- [x] **T6** `component-use` and `member`. Test: `components.test.ts`. Covers: AC10, AC12, AC13
- [x] **T7** `style` and `rule-order`; `route`, `schema` and `data-access` on hand-written indexes. Test: `styles.test.ts`, `routes-and-data.test.ts`. Covers: AC5, AC14, AC19
- [x] **T8** Files that were not read fully: fallback reasons, findings held back, `CHANGE_NOT_FULLY_ANALYZED`. Test: `incomplete.test.ts`. Covers: AC15, AC16, AC17, AC24
- [x] **T9** Paired evidence, with every rule of a selector and with a byte order mark. Test: `evidence.test.ts`. Covers: AC20
- [x] **T10** Every input list in another order gives the same bytes; layout row in `CLAUDE.md`. Test: `determinism.test.ts`. Covers: AC21

Coverage: AC1 T1; AC2 T2, T5; AC3 T4; AC4 T1; AC5 T7; AC6 T4; AC7 T2; AC8 T2; AC9 T3, T4; AC10 T6; AC11 T4; AC12 T6; AC13 T6; AC14 T7; AC15 T8; AC16 T8; AC17 T8; AC18 T2; AC19 T7; AC20 T9; AC21 T1, T10; AC22 T3; AC23 T5; AC24 T8.

## Notes on testing

- Before T8, a file with a syntax error can give false added and deleted entities. Nothing uses `detectChanges` until F07, and the feature merges as a whole.
- T5 also tests an unedited `.js` file with parameters and a class renamed to `.ts`: exactly `renamed`. It tests a `.js` file with JSX renamed to `.tsx`, and a rename where no grammar reads both texts, so that the stored hashes are used.
- AC16 needs a low file limit, so its test runs `runStages` with its own snapshot stage. `compareRevisions` gets no option for it.
- Expected results are written by hand from the spec, never copied from the output.

## Riskiest assumption

That hashing parts of a declaration names the right detail kind for syntax the experiments did not try. A mistake there gives a wrong or missing detail kind, which F08 would score wrongly, but not a missed change: whether an entity changed is decided by the full hash, and `declaration`, `body` or `markup` is given when no part explains it. T3 and T4 build the full table of AC9 first for this reason.

The exception is a rename that changes the grammar. There the hashes of a second parse decide *whether* an entity changed, so an error could hide or invent a change. The second parse is used only when it has no syntax error on either side.

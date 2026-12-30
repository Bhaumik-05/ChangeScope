# F07 — Follow-ups

Found by verification on 2026-12-30. None is a failure of an F07 acceptance criterion. Each was
reproduced, except where it says otherwise.

## In F04: an ambiguous call that is not reported

- **A function declared twice in one file gives its callers neither a link nor an unresolved
  reference.** This breaks "an ambiguous match becomes an unresolved reference with its candidates"
  (`CLAUDE.md`, FR-13). F07 did not cause it.
  - **Effect:** a change in either function reaches no caller, and no
    `POSSIBLE_DEPENDENTS_NOT_FOLLOWED` says so. The missing impact is silent.
  - **Reproduce:** index `function x() { return 1; }`, `function x() { return 2; }` and
    `export function user() { return x(); }` in one `.js` file. F03 gives `x` and `x#2`, but
    `dependencies`, `unresolvedReferences` and `diagnostics` hold nothing for the call. The same holds
    when the function is exported twice and called from another file.
  - **Suggested fix:** in `resolve/`, report such a use as `ambiguous` with both as candidates, with a
    test. Decided on 2026-12-30: this is repaired in F04, in the branch
    `bhaumik/fix-duplicate-functions`. F07 then gives the limitation without a change.

## In F04: a missing link

- **A class that extends a component class of the project is an ordinary class.** Given
  `class B extends Component {}` and `class P extends B { render() { … } }`, `P` has the kind `class`,
  so it has no `member` link to `render`.
  - **Effect:** a helper that `render` calls reaches `P.render`, but not `P` nor the page that renders
    it. This follows decision 0005 as written.
  - **Reproduce:** the sample of AC18 with `Panel` extending such a `B`, and a changed `label`.
  - **Suggested fix:** decide in F03 whether such a class is a `component`, or add the case to F04's
    known limitations.

## Large output

- **`causedBy` lists every nearest cause, so many changed files behind one barrel file make a very
  large result.** The plan names this as its riskiest assumption.
  - **Effect:** the plan measured 235 MB of JSON for 500 changed files with 5,000 importers. Since the
    repair below, lists are made only for the impacts that are kept. Not measured again.
  - **Suggested fix:** measure at G2. If needed, cap `causedBy` and add a count of the rest. That
    changes the contract, so decide it before F17 stores reports.

## Repaired in the verification round

- Paths and causes were made for every entity before the limits were applied. A chain of 20,000
  dependents took over 30 s and 2 GB for 10 impacts in each revision, and one of 40,000 ran out of
  memory.
- Each changed entity had a walk of its own over everything that it uses. With 1,000 changed entities
  above 20,000 unchanged ones that took over 18 s.
- No test noticed when the `baseId` step of the order of `affected` was removed.

The first two are covered by `large-graphs.test.ts`, the third by `affected.test.ts`.

# F08 — Follow-ups

Nothing is open.

## Repaired in F04

Found by verification on 2026-12-31 and repaired on the same day in the branch
`bhaumik/fix-double-definitions`, with `ENGINE_VERSION` 0.2.2. F08 did not cause them, and its code did
not change.

- **A false link to a function that is defined twice.** For methods, properties of an object,
  `exports.x = …`, two `var`, and a `function` with a `var` or with a function in a block, a caller was
  linked to the first definition, although the last one counts. An edit to the one that runs gave both
  scores 0 and no limitation. Each use is now `ambiguous` with all definitions as candidates, and the
  report has `POSSIBLE_DEPENDENTS_NOT_FOLLOWED`. An `exports.x` that is set twice links to the last one.
- **A silent call to a function that is defined in two clauses of a `switch`.** It is now `ambiguous`.

Both are covered by `declared-twice.test.ts`, and the limitation by `unfollowed.test.ts`. What is left
of this kind is in the [F04 follow-ups](../F04-js-ts-links/follow-ups.md).

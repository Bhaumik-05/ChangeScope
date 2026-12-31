# F08 — Follow-ups

Found by verification on 2026-12-31. Neither is a failure of an F08 acceptance criterion, and both are
in F04 (`packages/engine/src/resolve/`), which F08 does not change. Each was reproduced. They are
listed here because they make the scores of F08 wrong without a warning.

## In F04: a false link to a function that is defined twice

This breaks "an ambiguous match becomes an unresolved reference with its candidates" (`CLAUDE.md`,
SRS §3.3, FR-13). The repair of 2026-12-31 (pull request #50) covers two `function` declarations only.

- **Finding:** in each of these forms the use has a `CALLS` link to the first definition, `x`, and
  there is no unresolved reference. When the code runs, the last definition, `x#2`, counts.
  - `exports.x = function () {…}` twice, called from another file
  - a method `x` twice in one class or one object literal, called by `this.x()`, `new A().x()` or
    `o.x()`
  - `var x = function () {…}` twice with `module.exports = { x }`, called from another file
  - `function x() {}` and then `var x = function () {}`, called in the same file, or from another file
    through `module.exports = { x }` or `export { x }`
  - `function x() {}` at the top level and another in an `if` block of a script, called in the same
    file or through `module.exports = { x }`; here the second counts only when the block runs
- **Effect:** an edit to the last definition, which runs, gives no impact, both scores 0 and no
  limitation. An edit to the first, which never runs, gives a false impact and a structural score of
  5.28.
- **Reproduce:** compare two commits of a file `m.js` with
  `export class A { x() { return 1; } x() { return 2; } }` and
  `export function go() { return new A().x(); }`, where head changes `return 2` to `return 9`. The
  report has `A.x#2` as its changed entity, no impact, and only `TESTS_NOT_ANALYZED`.
- **Suggested fix:** in `declaredAlike` (`resolve/syntax.ts`) and `distinct` (`resolve/follow.ts`),
  treat every pair of definitions that write one binding or member as alike, whatever their form, and
  report the use as `ambiguous` with all of them. A getter with its setter, and a static with an
  instance method, are not alike. "A function that one block or file declares more than once" in the
  F04 spec needs to name these forms first.

## In F04: a silent call to a function that is defined twice in a `switch`

- **Finding:** two `function y() {}` in different clauses of one `switch` share a scope, but a call
  `y()` in that `switch` gives neither a link nor an unresolved reference.
- **Effect:** an edit to `y#2` gives both scores 0 and no limitation.
- **Reproduce:** compare two commits of
  `export function go(a) { switch (a) { case 1: function y() { return 1; } default: function y() { return 2; } y(); } }`,
  where head changes `return 2` to `return 3`.
- **Suggested fix:** `declaredAlike` groups by the parent of the declaration. For a clause, group by
  its `CaseBlock`.

# F06 — Change detection

**Status:** Shipped <!-- Draft → Approved → Planned → Building → Verified → Shipped -->
Approved: spec, Raj Mevawala, 2026-12-28
Approved: plan, dhruvrajsinh9765, 2026-12-29
Amended: schemas, models and collections, which the MongoDB part of F11 makes, as the approved F11 spec says, Raj Mevawala, 2027-01-02
**Requirements:** FR-18, FR-19. Touches NFR-02, NFR-04, NFR-06.
**Depends on:** F02 (Shipped), F03 (Shipped). Uses the links of F04 (Shipped) and the index of F05 (Shipped).
**Owner:** Dhruvraj

## Goal

Given the indexes of the effective base and the head and the Git difference between them, the engine returns which entities were added, modified or deleted, what kind of change each one is, and where the analysis was incomplete.

## In scope

- Matching entities across two revisions, also through file renames (FR-18)
- Added, modified and deleted entities, and file-level changes with a fallback reason (FR-18)
- Detail kinds, complexity differences and paired source evidence (FR-19)
- Limitations for changes that could not be analyzed fully (NFR-06)
- The rules for `endpoint`, `schema`, `model` and `collection` entities, tested on hand-written indexes

## Out of scope

- Reading Git, the merge base and `CONFIG_CHANGED` (F02)
- Making `endpoint`, `schema`, `model` and `collection` entities (F11).
- Which entities a change affects, and evidence paths (F07)
- Scores and the `AnalysisReport` (F08), the 25 features (F12)
- Detecting that a declaration moved to another file or got another name. It is deleted and added; moves are not guessed (M05).
- Naming the changed field of a schema (see "Routes and data access")
- Changes to `packages/contracts`. `ChangedEntity` is used as it is.

## Behaviour

### Input and output

Everything is computed in memory from what the earlier stages return. F06 does not call Git, read the repository's files or run any of its code. It may parse the texts it is given again, with F03's parser, because the index does not hold what the finer comparisons need.

| Input | From |
| --- | --- |
| For base and head: the `RepositoryIndex` | F05 |
| For base and head: the `ParsedFile` records (imports, exports, HTML references) and the text of the parsable files | F03, F02. The index does not hold them (see "Changes to other specs"). |
| `DiffResult` between the effective base and the head | F02 |

The output is engine-internal and holds:

1. `changedEntities`: a list of `ChangedEntity`, the contract type.
2. `evidence`: for each changed entity, the source text at its base range and at its head range, each absent where there is no such side. For a `selector` it is the text of every rule that mentions it, because its range covers only the first. It stays in memory for the later stages of the same run. It never reaches an index, a report or a limitation (FR-19 "locally", NFR-02).
3. `limitations`: a list of `Limitation`.

Fields of `ChangedEntity`:

| Field | Value |
| --- | --- |
| `key` | The key in head, or the key in base when there is no head side |
| `changeKind` | `added`, `modified` or `deleted` |
| `detailKinds` | From the closed list below, sorted, without repeats. It can be empty. |
| `baseId`, `headId`, `baseRange`, `headRange` | Those of the entity on each side. An added entity has only the head ones, a deleted one only the base ones. A modified entity has both, except in the fallback case where one side has no entity. |
| `complexityChange` | See "Complexity" |
| `fallbackReason` | See "Files that were not read fully" |

`changedEntities` is sorted by `key`, then `changeKind`, then `baseId`, then `headId`, in code-unit order. `limitations` follow the order that F05 uses for diagnostics (NFR-04).

### Matching (FR-18)

1. The path of a base entity is translated when the diff reports its file as `renamed`.
2. An entity of base and one of head match when the translated path, the kind and the qualified name are equal. The package is not compared: it follows from the path, and adding a `package.json` above unchanged files must not report them all as deleted and added.
3. A `file` or `document` entity matches by translated path alone, because its qualified name is the file name.
4. A `package` entity matches by its folder. Its hash covers nothing, so it is never `modified`. A moved package folder is deleted and added.
5. **Entities that share a name.** When one file has several entities with the same kind and qualified name, their keys end in no number, `#2`, `#3` (F01). In such a group, entities with equal hashes are paired first, in source order, then the remaining ones in source order. What is left is added or deleted. So a pair can have different suffixes in base and head: `key` is the head key, and both IDs are kept. A pair with equal hashes is not reported just because its suffix changed. Two entries of the result can have the same `key`; their IDs tell them apart.
6. A different kind does not match. A `function` that now returns JSX is a `component`, so it is deleted and added.

Every entity is compared, not only those in changed files: an endpoint's path can change through an edit in another file that mounts its router.

Point 5 departs from the wording of FR-18, "match entities by key". See open question 1.

### Added, modified and deleted (FR-18)

- **Added** or **deleted**: no match on the other side. A new file gives its `file` or `document` entity and every entity in it; a deleted file the same.
- **Modified**: matched, and at least one of these holds:
  - the content hash differs
  - `exported` differs
  - the file was renamed (`file` and `document` only)
  - the order of rules changed (stylesheet `file` only)
  - one of its methods, or a function nested in one, changed (class component only)
  - the fallback applies (`file` and `document` only)
- A different range, package, layer or role alone is not a change. An entity that only moved within its file is not reported.
- An edit to comments or formatting changes no hash (F03), so nothing is reported.
- An edit outside every named entity changes the hash of the file, so the file is `modified` (FR-18).
- F03 leaves nested entities out of the hash of what contains them, so editing a method reports the method and not its class or file. Class components are the exception (below).
- Changed entities in test files are reported like any other. Later features exclude them where the SRS says so.

### Detail kinds (FR-19)

The list is closed. Categories are those of FR-19.

| Detail kind | Category | Given to | When |
| --- | --- | --- | --- |
| `signature` | interface | Entities with a signature | The parameters or the return type differ, of the function itself or of one of its overload signatures. The complete parts are compared by the normalized tokens of F03, not the signature text, which is cut at 200 code units and keeps some layout. The value of a default does not count; whether there is one does. |
| `body` | code | Entities with a signature; `file` | Callable: the tokens of its body outside JSX differ, or the value of a default. File: its own tokens outside import and export statements (below) differ. |
| `markup` | markup | Callables; `document` | Callable: its JSX differs, expressions inside it included. Document: anything but a script or stylesheet address differs. |
| `component-use` | markup | A `component`, or a method of a class component, whose hash differs | The set of components it renders, by its `RENDERS` links, differs. Targets are compared after matching, so a renamed target file is not a difference. |
| `declaration` | code, interface | `variable`, `class`, class `component`, `interface`, `type`; a callable as a last resort | Not callable: its hash differs for any reason other than an added or removed `export` keyword. Callable: its hash differs and no other detail kind explains it, such as `async`, a decorator or the form of its export. |
| `imports` | code | `file` | Its import records differ: specifier, names or re-export. For a stylesheet, its `@import`s. |
| `exports` | interface | Entities; `file` | Entity: its `exported` flag differs. File: its export records differ. |
| `member` | code | Class `component` | One of its own methods, or a named function nested in one, was added, modified or deleted |
| `resource-links` | markup | `document` | Its script or stylesheet addresses differ |
| `style` | styling | `selector`, `style-rule` | A declaration, the selector text or a surrounding condition of one of its rules differs |
| `rule-order` | styling | Stylesheet `file` | See "Order of CSS rules" |
| `renamed` | code | `file`, `document` | The diff reports the file as renamed |
| `route` | interface | `endpoint` | See "Routes and data access" |
| `schema` | data access | `schema` | See "Routes and data access" |
| `data-access` | data access | `model`, `collection` | Its hash differs |

- Several can apply to one entity.
- A `file` gets `imports`, `exports` or `body`, and a `document` `markup` or `resource-links`, **only when its own hash differs**. F03 also makes records for code that belongs to an entity, such as `export function b() {}` or a `require` inside a function. Those alone do not change the file, even when it is also renamed.
- Records are compared without their ranges.
- An **import statement** is an `import` declaration, an `@import`, or a declarator that F03 records as an import, such as `const x = require('x')`. An **export statement** is an export list, an `export … from`, an `export default` of an expression, or an assignment to `module.exports`, `module.exports.x` or `exports.x`. An import inside another statement is both: adding `app.use(require('./r'))` gives `imports` and `body`.
- `component-use` ignores a target whose file is broken or not analyzed on the side where the link is missing (see "Files that were not read fully").
- `component-use` also ignores a missing link when a file that the component's own file imports directly is broken or not analyzed on the side where the link is missing, such as a `ui/index.js` that exports the target again. Those files are found from the `IMPORTS` links of the side that has the `RENDERS` link. This does not apply to a target in the component's own file, or in a file that it imports directly: such a link does not depend on another file.
- A `file` whose hash differs with none of `imports`, `exports` and `body` found, such as two imports in another order, gets `body`. A `document` in the same position gets `markup`.
- An added or deleted entity has no detail kind, except `route` for an endpoint and `schema` for a schema, because the scoring rules count changed routes and schemas (SRS §3.6).

**Exports.** On an entity, `exports` means only that the flag changed.

| Edit | Reported |
| --- | --- |
| `export` added to `function a` | `a`, `exports`. The keyword belongs to `a`, so the file's tokens do not change. |
| `a` added to `module.exports = { … }` or to an export list | `a`, `exports`, and the file, `exports` |
| `export { a }` becomes `export { a as b }` or `export { a as default }` | Only the file, `exports`: `a` is still exported and its own code is the same |
| `export function a` becomes `export default function a` | `a`, `declaration`. The flag stays true and the file's tokens do not change, so the file is not reported. |

### Renamed files

- The `file` or `document` entity is reported once, `modified` with `renamed`, with `baseId` under the old path and `headId` under the new one. Its entities are matched across the rename and reported only if they changed (SRS §3.5).
- When `renamed` is its only detail kind and it has no fallback reason, **F07 does not spread impact from it**. With any other detail kind, or a fallback reason, it spreads like any changed file.
- A file in head that still imports the old path has an `UnresolvedReference` in the head index (`module-not-found`, F04). F06 does not repeat it. F08 puts it in `unresolvedReferences` of the report, which F20 and F21 show.
- A renamed file with no `file` or `document` entity on either side, such as a `.md` or `.json` file, gives no changed entity.

### Class components

When F06 was built, nothing linked a class component to its own methods. Decision [0005](../../decisions/0005-class-member-links.md) adds that link, and `member` stays as it is. Without the link, a change in `render` would not reach whatever renders the component. When a method of a class component, or a named function nested in one, is added, modified or deleted, the component is therefore `modified` too, with `member`. If the component's own hash changed as well, it is reported once with both detail kinds. The methods are reported as usual.

This is only for a matched entity of kind `component`. An ordinary class is not marked: its methods are reached through calls. A component that is itself added or deleted has no `member`.

`member` covers only changes inside the component. When a method is merely *affected*, as when `render` calls a helper that changed, F07 has to continue from the method to its component (see "Changes to other specs").

### Order of CSS rules

Swapping two rules changes no hash (F03), but the later rule wins, so the page can change.

- The order is taken from the start of the range of each `selector` and `style-rule` entity. F03 gives a selector the range of the first rule that mentions it.
- Only entities matched with **equal hashes** are compared. Equal hashes mean the same rules in the same sequence, so the first rule is the same one on both sides. If two of them come in one order in base and in the opposite order in head, the stylesheet `file` is `modified` with `rule-order`.
- Adding, deleting or editing a rule is never `rule-order` by itself. An entity that gained or lost a rule has another hash and is not compared.

### Routes and data access

F11 makes these entities. F06 applies the rules above to them, with these consequences.

- An endpoint's key holds its method and path. Changing either gives a deleted endpoint and an added one, both with `route`. `route` on a **modified** endpoint means that its definition changed under the same key. F11 decides what the hash of an endpoint covers.
- A `collection` exists only through its uses. It is added or deleted with them, but not when a file that it came through was not read in one of the revisions: then it is counted in that file's limitation. The files are those of "A file that was not read" in the F11 spec.
- FR-19 says "model fields". F06 reports that a schema changed, with `schema`, and **does not name the field**. Any change to the schema's own tokens counts, its options included. `ChangedEntity` has no place for a field name.

### Complexity

- Matched, with a complexity on both sides: head minus base, 0 included.
- Added: its complexity. Deleted: minus its complexity. The missing side counts as 0 only here, where it is known not to exist.
- Not set for an entity without a complexity, or matched with a complexity on one side only (a component that changed between a function and a class).
- An entity that is missing because its file could not be read is not reported, so it has no `complexityChange`. The limitation says that the total is incomplete.

### Files that were not read fully

For a file that exists in a revision, that side is **broken** when it has a `PARSE_ERROR`, and **not analyzed** when the index has no `file` or `document` entity for it: skipped (F02), nested too deeply (F03), or of a type that is not parsed.

**The file is in both revisions** (a rename included), and at least one side is broken or not analyzed:

- Entities found on both sides are compared as usual, except that `exported` is not compared when a side is broken: an error in an export list makes intact functions look unexported.
- An entity found on one side only is **not** reported as added or deleted.
- If the file is in the diff, and an entity was found on one side only or the file's own hash differs or a side is not analyzed, the `file` or `document` entity is `modified` with a `fallbackReason`: `not-analyzed` when that holds for a side, otherwise `syntax-error`. Its detail kinds are `renamed` when the file was renamed, and otherwise none. When one side is not analyzed, only the ID and range of the other are set.
- With a syntax error in both revisions the same rules apply. An edit to comments only leaves the hashes equal, so nothing is reported.
- A file with a fallback reason spreads impact in F07 like any changed file.
- If neither side is analyzed there is no entity to report, only the limitation.
- If the file is not in the diff, such as one that the file limit skipped in one revision only, no entity is reported for it.

**The file itself was added or deleted**: the entities that could be read are reported as added or deleted, with the limitation. There is no fallback reason.

**Limitation.** `CHANGE_NOT_FULLY_ANALYZED`, once for each such file, with its head path, or base path for a deleted file. The message gives the cause, the number of entities found on one side only, and says that added or deleted entities and changed exports may be missing and that the complexity total is incomplete. It is given:

- for each file in the diff with a broken or not analyzed side, when the file is of one of the six types or one of the types that F02 lists under `UNSUPPORTED_FILE_TYPE`, on either side
- for each file that is not in the diff but has entities on one side only because the other is not analyzed

It is not given when the edit left all hashes equal and every entity matched, nor for a file that both sides skip as `node-modules`, `build-output`, `minified`, `symlink` or `submodule`, which are excluded by design.

### `mern-orders` (worked by hand)

Head adds `shippingAddress` to `OrderSchema` in `server/src/models/order.ts`. The result has exactly one entry:

| Field | Value |
| --- | --- |
| `key` | `server\|server/src/models/order.ts\|schema\|OrderSchema` |
| `changeKind`, `detailKinds` | `modified`, `schema` |
| `baseRange`, `headRange` | Lines 3 to 11, lines 3 to 12 |
| `complexityChange`, `fallbackReason` | Not set |

`Order` is not reported: its own tokens are the same. There is no limitation. F11 makes the `schema`, as `expected.json` lists it.

## Changes to other specs

These are for those features. Nothing here edits them or the SRS.

| Where | Change |
| --- | --- |
| F05 | A comparison needs the parse records and texts of a revision beside its index. `indexRepository` returns only the index, and must keep doing so for the runner. The F06 plan decides how the stage results are handed over; the texts still never reach the index. |
| F07 | Does not spread from a file whose only detail kind is `renamed` and that has no fallback reason. Spreads from a file with a fallback reason, on whichever side has an ID. **Continues from an affected method of a class component to the component**. The `member` links do this (open question 5). Two changed entities can share a `key`, and `Impact.causedBy` holds keys, so F07 decides how to keep such causes apart. When a changed entity is a candidate of an unresolved reference, F07 decides whether to report that caller as a limitation. FR-20 excludes unresolved candidates from traversal, so it must not become an impact. |
| F08 | Lists unresolved references of the head index, among them imports of a renamed file's old path. |
| F11 | **Run the `mern-orders` comparison again** and get the `schema` entity `OrderSchema` that `expected.json` lists, `modified` with `schema`, in place of the `variable`. Decide what the hash of an endpoint covers. An endpoint can disappear because the file that *mounts* its router was not read; it must not then be called deleted (open question 4). |

## Edge cases

| Case | Expected result |
| --- | --- |
| Base equals head | Empty lists, no limitation |
| An empty file is added | The `file` entity, added |
| A file changes only in line endings or a byte order mark | Nothing |
| File mode change only | Nothing |
| A function is moved to another file | Deleted and added; both files only if their own tokens changed |
| A function is renamed | Deleted and added |
| A function moved within its file | Nothing |
| A nested named function changes | Only that function |
| A destructuring's value changes | Every variable from it (F03) |
| A file is renamed from `.js` to `.ts` | `renamed`; its entities match, because the kind and name are the same |
| A file is renamed from `.js` to `.mjs` | Fallback `not-analyzed`, `renamed`, only the base ID; the entities are not called deleted |
| A `package.json` is added above existing files | The package is added; the files' entities are not reported |
| An entity's target was deleted, and the entity's own code is unchanged | Only the target is reported |
| A file grew past 1 MB | Fallback `not-analyzed` |
| A selector's rule is deleted, but other rules mention it | `modified`, `style` |

## Acceptance criteria

Each one can be checked by a test. Never renumber them.

- **AC1** (FR-18) Given an added, an edited and a deleted function in one file, then exactly these three are reported, with the change kind, the IDs and the ranges of the sides that exist, and not their file. Given an added and a deleted file, then the `file` entity and every entity in it are reported, with no limitation. Every entry passes `ChangedEntitySchema`.
- **AC2** (FR-18, SRS §3.5) Given a file that is renamed and one of its functions edited, then the file is `modified` with exactly `renamed`, with `baseId` under the old path and `headId` under the new one; the function is `modified`; no other entity is reported. Given a renamed file that also gains an exported function, and one whose function gains a `require`, then each file still has exactly `renamed`.
- **AC3** (FR-18, SRS §3.5, must not) Except for the cases under F03's "Known limitations": given edits to comments, whitespace, quotes and trailing commas only, in a script, an HTML file and a stylesheet, then no entity is reported and there is no limitation.
- **AC4** (FR-18, SRS §3.5) Given a function that is deleted together with its caller, then both are `deleted` with only a `baseId`. (Keeping the base evidence path is F07's.)
- **AC5** (FR-18, SRS §3.5) Given a stylesheet where only a declaration of `.banner` changes, then exactly the `.banner` selector is reported, `modified` with `style`, and not the file or another package's `.banner`.
- **AC6** (FR-18) Given an edit to a module-level statement that belongs to no named entity, then exactly the `file` is `modified`, with `body` and no fallback reason.
- **AC7** (FR-18) Given functions that share a name, with the first of two deleted, then exactly that one is `deleted`, and the other, now without `#2`, is not reported. Given three, with the first deleted, the second unchanged and the third edited, then the second is paired by its hash and the rest by source order (see "Known limitations"): the result is one `modified` entry (`baseId` of the first, `headId` ending in `#2`, `key` ending in `#2`) and one `deleted` entry (`baseId` ending in `#3`), and the second is not reported.
- **AC8** (FR-18, must not) Given a `package.json` added above unchanged files, then only the package is reported. Given a function that only moved within its file, then nothing is reported. Given a function moved to another file, or that became a `component`, then it is `deleted` and `added`.
- **AC9** (FR-19) Given one edit for each condition in the "Detail kinds" table, `route`, `schema` and `data-access` excepted, then the entity has exactly the detail kinds listed. This includes a parameter type past the 200th code unit of a signature (`signature`), a changed default value (`body` and not `signature`), an overload with another parameter type (`signature`), an edited body with a parameter list that is only laid out differently (`body` alone), and an `async` added (`declaration`). For a file it includes `const x = require('x')` added (`imports` alone), a property that is no function added to `module.exports = { … }` (`exports` alone), and `app.use(require('./r'))` added (`imports` and `body`).
- **AC10** (FR-19) Given a component that renders another component more than before, then it has `markup` and `component-use`. Given a component that is unchanged but whose rendered component was deleted or its file renamed, then it is not reported. Given a component with an edited body whose rendered component can no longer be read because of a syntax error, then it has no `component-use`.
- **AC11** (FR-19) Given each row of the "Exports" table, then exactly the listed entities are reported with the listed detail kinds.
- **AC12** (FR-18) Given a class component with a method edited, one added and one deleted, in three separate runs, then the component is `modified` with exactly `member`, beside the method. Given an edit to a named function nested in `render`, then the same, beside that function. Given its `extends` changed as well, then it is reported once, with `declaration` and `member`.
- **AC13** (FR-18, must not) Given an ordinary class with a method edited, added or deleted, then the class is not reported.
- **AC14** (FR-18) Given two CSS rules for `.a` and `.b` that swap places, then exactly the stylesheet `file` is `modified`, with exactly `rule-order`. Given a rule only added or only deleted before, between or after others, including the first of two rules for `.a`, then no `rule-order` is reported.
- **AC15** (FR-18, NFR-06) Given a file in both revisions, with a syntax error inside one function in head only, then that function is not reported as deleted, an edited intact function is `modified`, the file is `modified` with the fallback reason `syntax-error` and no detail kind, and `CHANGE_NOT_FULLY_ANALYZED` has its path and says that the complexity total is incomplete. The same holds with the error in base only (not added), and with errors in both revisions. Given an export list that is left unclosed in head, then the functions it names are not reported.
- **AC16** (FR-18, NFR-06) Given a file that is parsed in base and skipped in head as oversized, then its entities are not reported as deleted, the file is `modified` with `not-analyzed`, no detail kind and only a `baseId`, and the limitation is given. Given a file that is not in the diff and is skipped in head by the file limit, then no entity is reported and the limitation is given.
- **AC17** (FR-18, NFR-06) Given an added file, and a deleted file, each with one broken and one intact function, then the file and the intact function are reported as added or deleted with no fallback reason, and the limitation is given. Given a file with the same syntax error in both revisions and an edit to a comment only, then no entity is reported and F06 gives no limitation.
- **AC18** (FR-19) Given functions of hand-counted complexity that are added (4), deleted (3), and modified from 2 to 5 and from 3 to 3, then `complexityChange` is 4, -3, 3 and 0. Given a modified variable, class or selector, and a component that changed from a function to a class, then it is absent.
- **AC19** (FR-19) Given hand-written indexes, then an endpoint modified under the same key has `route`; an endpoint with another path is one `deleted` and one `added` entry, both with `route`, even when its file is not in the diff; a changed `schema` has `schema`; and a changed `model` has `data-access`.
- **AC20** (FR-19, NFR-02) Given modified, added and deleted entities whose code holds distinct markers, then the evidence of each holds the text at its base and head ranges, with the absent side absent, also in a file with a byte order mark. No marker appears in the JSON of `changedEntities` or `limitations`.
- **AC21** (FR-18, NFR-04) Given the same inputs with every list in another order, then the result is byte-identical as JSON and sorted as described. Given base equal to head, then all lists are empty.
- **AC22** (FR-18) Given `mern-orders`, then the result is exactly the entry in "`mern-orders`", with no limitation.
- **AC23** (FR-18) Given a renamed file and a second file that still imports the old path, then F06 reports only the renamed file and no limitation of its own, and the head index holds the unresolved reference.
- **AC24** (FR-18, NFR-06) Given a changed `.vue` file, and a changed file that is oversized in both revisions, then no entity is reported and each gives the limitation. Given a file nested too deeply in head only, then it is `modified` with `not-analyzed`. Given a file renamed from `.js` to `.mjs`, then it is `modified` with exactly `renamed`, `not-analyzed` and only a `baseId`, and its functions are not reported. Given changed files under `node_modules` and `dist`, a changed `.min.js` and a changed `.md`, then there is no entity and no limitation.

## Known limitations

- A CSS move that leaves the first ranges in the same order is not detected: `.a`, `.b`, `.a` becoming `.a`, `.a`, `.b`. Neither is a move of a selector that was also edited; that selector is reported as `modified` itself.
- `rule-order` is reported even when the two rules can never apply to the same element.
- When a stylesheet has identical style rules and one of them is added or deleted, those rules are left out of the `rule-order` comparison, because nothing tells which one it was. A real move of one of them in the same edit is not reported.
- An inline change of export form, such as `export function a` to `export default function a`, is reported on the entity as `declaration`, and not on the file.
- When several entities share a name and none of the changed ones has an equal hash, they are paired in source order. If the first of two is deleted and the second edited, the result is the first as `modified` and the second as `deleted`.
- `baseRange` and `headRange` of a selector are those of its first rule, so in a report they can show the same text when a later rule changed. Showing the other rules needs a contract change.
- When only the condition of a surrounding `@media` rule changes, the selector is `modified` with `style`, but its base and head evidence show the same text.
- A component from a library has no `RENDERS` link, so starting to use one is `markup` without `component-use`.
- A longer chain of re-exporting files is not followed for `component-use`. If a component comes through `ui/index.js`, which exports it from `cards/index.js`, and only the second is broken, the missing link counts, and an edited component can get a false `component-use`.
- What F03 lists as changing a hash without a change in meaning, or the reverse, applies here too.
- In a file that is not UTF-8, an edit that only changes an invalid byte is not seen, because F02 reads every such byte as the same replacement character. F06 reports no entity and no limitation. Only the `INVALID_UTF8` limitation of the index hints at it.
- Git decides what is a rename. Below 50% similarity, or past its rename limit, the file is deleted and added, with all its entities.
- When two files swap names, or a new file takes the old path of a renamed one, Git reports no rename, so their entities are deleted and added.
- When a rename changes the grammar and no grammar reads both versions, unedited code can be reported as `modified`.
- A changed Mongoose schema method or static, such as `userSchema.methods.matchPassword`, is reported as `modified`, but its callers have only an `unknown-receiver` unresolved reference (F04), so impact does not reach them.

## Open questions

None is BLOCKING.

1. **Not blocking, but the approver decides: a clarification of FR-18.** FR-18 says "match entities by key after applying file renames". This spec pairs entities that share a name by equal hash first, and does not compare the package. A strict match would report a deleted first duplicate as "modified" and name the wrong one as deleted, even when the other is unchanged. The SRS is not edited. Recommended: accept, and add the clarification to the SRS in a change of its own. Approving this spec approves the reading.
2. Not blocking (F08, F11): SRS §3.6 counts "changed signatures, routes and schema fields". F06 supplies changed schemas, not fields. Either F08 counts each changed schema once, or F11 supplies the changed fields, which needs a contract change. Recommended: count changed schemas, and record it as a decision. F08 also decides whether a changed route path, a deleted and an added endpoint, counts once or twice.
3. Not blocking (F07): FR-18 and SRS §3.3 mark a file as changed for any edit outside a named entity, and then follow `IMPORTS`. Adding one import therefore marks every module that imports the file as affected, and moving a file does so when its relative imports are rewritten. F06 follows the SRS and supplies `imports`, so that F07 can treat such files differently if the team decides so. Recommended: keep the SRS rule, and measure the noise at G2.
4. Not blocking (F11): how to tell that an endpoint is missing because the file that mounts its router was not read. The rules here look only at the file that holds the entity.
5. **Decided on 2026-12-30: option A, with `REFERENCES` and the rule `member`** (decision [0005](../../decisions/0005-class-member-links.md)). The question was how impact continues from an affected method of a class component to the component. It conflicts with two rules: SRS §3.3 says that file containment is for navigation only and that impact follows eligible edges, and `EvidencePath.steps` holds only `Dependency` items, so a step from a method to its component cannot be shown. The options:
   - **A. Add a dependency from the component to each of its methods.** Impact then follows it in reverse, and the evidence path holds it like any other step. It needs a type and a rule: an existing type such as `REFERENCES` leaves the contract as it is, but SRS §3.3 has to allow this link, and a new type changes the contract too. It changes the output of F04 (Shipped), the component's fan-out, and the distances. With it, a changed method reaches the component by itself, so `member` would have to be reviewed.
   - **B. Change the SRS and the contract.** SRS §3.3 allows impact to pass from a method to its class component without a dependency, and `EvidencePath` gets a kind of step for it. The graph and F04 stay as they are, but every reader of a path (F07, F08, F09, F20) has to handle the new step.

   The team chose A. `member` was reviewed and stays.

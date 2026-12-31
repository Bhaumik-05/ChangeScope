# F07 — Impact and evidence paths

**Status:** Shipped <!-- Draft → Approved → Planned → Building → Verified → Shipped -->
Approved: spec, Raj Mevawala, 2026-12-30
Approved: plan, dhruvrajsinh9765, 2026-12-30
**Requirements:** FR-20, FR-21. Touches NFR-02, NFR-03, NFR-04, NFR-06.
**Depends on:** F05 (Shipped), F06 (Shipped). Needs the `member` links of decision [0005](../../decisions/0005-class-member-links.md) (Accepted).
**Owner:** Bhaumik

## Goal

Given two indexed revisions and the changes between them, the engine returns which entities may be affected in each revision, how far away they are, and one evidence path for each.

## In scope

- Reverse traversal of the base graph and the head graph, with limits (FR-20)
- One representative shortest path and the nearest causes for each impact (FR-21)
- A combined list of distinct affected entities, grouped by layer (FR-20, FR-21)
- Limitations for traversal limits and for callers that could not be followed (NFR-06)
- The `member` links of decision 0005, made in F04's resolver in a pull request of its own

## Out of scope

- Links of styles (F10), and of Express, HTTP and MongoDB (F11). Their rules are tested here on hand-written graphs.
- Test mapping and ranking (F09), scores, cycle detection and the `AnalysisReport` (F08), the 25 features (F12)
- Following a reference that has no proven target
- Showing impacts (F20, F21)

## Behaviour

### Input and output

The input is the result of F06's `compareRevisions` (both indexes, the diff and `changedEntities`), and the limits. F07 works in memory. It reads no file and no source text.

The output is engine-internal and holds:

1. `impacts`: a list of `Impact`, the contract type.
2. `affected`: the combined list (see "Combined list").
3. `limitations`: a list of `ReportLimitation`, each with the one revision that it is about in `revisions` (changed by F08).

### Where impact starts (FR-20)

Each changed entity is a start in every revision where it has an ID: a deleted one in base, an added one in head, a modified one in both. A file that F06 reports with a fallback reason and only one ID starts in that revision only.

- **Exception:** a `file` or `document` whose only detail kind is `renamed` and that has no fallback reason is not a start.
- A changed `file` spreads through `IMPORTS`, step by step, also when only its imports were edited (SRS §3.3).

### What impact follows (SRS §3.3)

- Every dependency, from its target back to its source. This includes `member`.
- **Not** a dependency whose source is in a test file, which is an entity with the layer `test`. So nothing in a test file is ever an impact.
- Never an unresolved reference or one of its candidates, and never file containment.
- Base and head are traversed separately. No path has steps from both.

### Impacts

An entity is an impact in a revision when a start **other than itself** is reached from it by one or more of these links. Its distance is the smallest number of links to such a start. A file that was only renamed is no start, so it is no cause either.

- A changed entity can therefore be an impact as well, when it depends on another changed one. A caller that is deleted together with its function keeps its path in base (SRS §3.5).
- An entity is never an impact of itself, also not through a cycle.
- Distance 1 is direct; a greater distance is transitive (FR-21).

| Field of `Impact` | Value |
| --- | --- |
| `entityId`, `revision`, `revisionSha` | The affected entity in that revision |
| `distance` | As above. Equal to the number of steps. |
| `evidencePath.steps` | The links from the change to the affected entity, in impact direction as in SRS §3.4. The target of the first step is a start, and the source of the last one is the affected entity. Each step keeps its type, status, rule and evidence ranges. |
| `inferred` | True when a step of the path is inferred |
| `causedBy` | See "Causes" |
| `truncated` | See "Limits" |

**Which path (FR-21).** Among the shortest paths, the one with the fewest inferred links. If several remain, their entity IDs are compared one by one, starting next to the affected entity, and the smaller ID wins. Between two links that join the same entities, a resolved one wins, then the first type in code-unit order.

A longer path that is fully resolved does not replace a shorter one with an inferred link.

`impacts` is sorted by revision (base first), distance and `entityId`.

### Causes

`causedBy` holds the IDs, in that revision, of every start at exactly the impact's distance, sorted. An ID equals the `baseId` or `headId` of a `ChangedEntity`, so two changes that share a key stay apart. The path ends at one of them.

**`causedBy` lists only the nearest causes. Farther ones may exist.** The spec does not report whether they do.

### Limits (SRS §5.1, NFR-03)

The defaults are depth 10 and 5,000 impacts. Both are configurable, and both apply to each revision separately.

- Distance 10 is kept; what lies beyond it is left out.
- Impacts are kept by distance, then by entity ID. So when the 5,000 limit falls inside one distance, the smallest IDs are kept.
- `truncated` is true on an impact when a limit left out an entity that depends on it directly, and that entity would be an impact without the limit but is not one in that revision's result. Links from test files, and dependents already listed by another path, do not count.
- When the entity limit cuts, traversal of that revision stops there (FR-20), so only `IMPACT_ENTITY_LIMIT` is given for it, even if the graph is also deeper than the depth limit.
- For each revision, the limit that left something out gives one limitation: `IMPACT_DEPTH_LIMIT` or `IMPACT_ENTITY_LIMIT`. Its message names the revision and the limit. It is given even when no impact can carry the mark, as when one changed entity has more than 5,000 direct dependents.

### Callers that could not be followed (NFR-06, FR-21)

When a changed or affected entity is a candidate of an unresolved reference in the same revision, there is no impact from that reference. Instead there is one `POSSIBLE_DEPENDENTS_NOT_FOLLOWED` limitation for that entity and revision, with the path and range of the entity. Its message holds the qualified name, the revision and the number of distinct callers. Callers in test files and the entity itself are not counted; a caller that is an impact by another path is. When the count is 0 there is no limitation. "Changed" means here an entity where impact starts, so a file that was only renamed counts only when it is itself affected.

The report's list of unresolved references comes from F08. F07 does not repeat it, nor the diagnostics of the indexes. A caller in a file that could not be read has no links, so it cannot be found; the `PARSE_ERROR` or the skip reason in the index is what tells the reader.

`limitations` follow the order that F05 uses for diagnostics.

### Combined list

`affected` holds one entry for each distinct entity that is an impact in at least one revision. Base and head entities are matched as F06 matches them, renames included.

| Field | Value |
| --- | --- |
| `layer`, `key` | Those in head, or in base when there is no head side |
| `baseId`, `headId` | The entity on each side, where it exists |
| `base`, `head` | `distance` and `inferred` of the impact in that revision, absent where it is not an impact |
| `direct` | True when either distance is 1 |

The list is grouped by layer in the order of `LayerSchema`, then sorted by `key`, `baseId` and `headId`.

### `mern-orders` (worked by hand)

- **Hand-written graph:** the 14 `impacts` of `expected.json`, 7 in each revision.
- **Real run until F10 and F11 ship:** `OrderSchema` is a `variable`, and only F04's links exist. Each revision has these four, all resolved and caused by `OrderSchema`:

| Distance | Entity | Link |
| --- | --- | --- |
| 1 | `Order` | `REFERENCES` |
| 2 | `createOrder` | `REFERENCES` |
| 3 | `server/src/routes/orders.ts`, file | `REFERENCES` |
| 4 | `server/src/app.ts`, file | `IMPORTS` |

`orders.test.ts` imports `app.ts` and is not an impact.

## Changes to other specs

For those features, unless a row says that it is done.

| Where | Change |
| --- | --- |
| Contracts | The comment on `Impact.causedBy` says "keys". It becomes "IDs, in this revision, of the nearest changed entities that cause it". The shape stays. A pull request of its own, before F07 is built. |
| SRS §3.3, F04, F06 | The wording in decision 0005. Done. |
| F08, F12 | Each decides whether impacts that are also in `changedEntities` count towards its totals (SRS §3.6 "Affected entities"; §4.2 F13 to F16 and F19). They count from `affected`, where an entity appears once. |
| F10, F11 | Add their part of the 14 rows to the real run. With both shipped it equals `expected.json`. |
| F20, F21 | Label `causedBy` as the nearest causes, and say that farther ones may exist |

## Edge cases

| Case | Expected result |
| --- | --- |
| Base equals head | Empty lists |
| A changed entity that nothing uses | No impact |
| An entity that is affected in base only, because head no longer calls the changed code | An impact in base; one entry in `affected` with no `head` distance |
| A renamed file that imports a changed file | An impact like any other, though it is no start itself |
| An added or deleted package | No impact: nothing links to a package |
| A changed test helper that only tests import | No impact |

## Acceptance criteria

Each one can be checked by a test. Never renumber them.

- **AC1** (FR-20, FR-21, SRS §3.4) Given the hand-written `mern-orders` graphs with `OrderSchema` modified, then `impacts` is exactly the 14 rows of `expected.json`. The path of `Checkout` is `USES_SCHEMA`, `WRITES`, `HANDLED_BY`, `REQUESTS`, `CALLS`, in that order, and it starts at `OrderSchema`. Each step keeps the type, status, rule and evidence of its link; the test gives each link a rule and range of its own, because `expected.json` has none.
- **AC2** (FR-20) Given the real `mern-orders` repository, then `impacts` is exactly the four rows in "`mern-orders`" for each revision, with no limitation. F10 and F11 update this criterion when they ship.
- **AC3** (FR-20, SRS §3.5) Given a JSX component that calls a TypeScript helper imported through an alias, and the helper changes, then the component is an impact at distance 1, and its step has the range of the call.
- **AC4** (FR-20, SRS §3.5, must not) Given a shared module with one changed function and two components that import the module, of which one calls the function, then only that component is an impact, and neither file is.
- **AC5** (FR-20, FR-21, SRS §3.5) Given a function deleted together with its caller, then the caller is an impact in base at distance 1 with the base link as its path, and there is none in head. In every test of this list, all IDs of a path carry the SHA of its revision.
- **AC6** (FR-20) Given an added, a deleted and a modified function, each with one unchanged caller in both graphs where the function exists, then the impacts are in head only, in base only and in both.
- **AC7** (FR-20, FR-21, SRS §3.5) Given a hand-written graph where only `.banner` changes, a page has an inferred `USES_STYLE` link to it and another package has a `.banner` of its own with its own page, then the first page is an inferred impact at distance 1, and the other package has none.
- **AC8** (FR-21, SRS §3.5) Given a hand-written graph where the model used by the handler of SRS §3.4 changes, then the endpoint is an impact with `inferred` false, and `placeOrder` and `Checkout` are impacts with `inferred` true.
- **AC9** (FR-20, FR-21, must not) Given a changed method that is a candidate of two unresolved references in two functions and one in a test file, and an affected method that is a candidate of one, then none of these callers is an impact, and there is one `POSSIBLE_DEPENDENTS_NOT_FOLLOWED` for each method and revision, with the counts 2 and 1. Given a changed method that is a candidate only of references in test files, then there is no limitation. Given a request with two candidate endpoints, of which one changes, then the client function is no impact and the limitation is given.
- **AC10** (FR-20, must not) Given a changed function that calls itself, and one in a cycle of three, then neither is an impact of itself, and the other two of the cycle are impacts. Given two changed functions that call each other, then each is an impact at distance 1, caused by the other only.
- **AC11** (FR-21) Given an entity with two changed entities at distance 2 and one at distance 3, then `causedBy` holds exactly the IDs of the first two, sorted, whatever the input order. Given two changed entities that share a key, one modified and one deleted, that are both used by one function, then its `causedBy` in base holds both IDs.
- **AC12** (FR-21) Given two shortest paths with one and no inferred link, then the second is shown and `inferred` is false. Given two with equal numbers of inferred links, then the one with the smaller entity ID next to the affected entity is shown. Given a resolved and an inferred link between the same two entities, then the resolved one is shown. Given a path of one inferred link and a resolved path of two, then the distance is 1 and `inferred` is true.
- **AC13** (FR-20, SRS §3.3, must not) Given a test file that calls a changed function and another that imports a changed file, then neither is an impact, nor is anything reached only through them. Given a changed function in a test file that production code calls, then that caller is an impact.
- **AC14** (FR-20, SRS §3.3) Given a file with an edit outside any named entity, and one where only an import was added, then the files that import it, directly and through another file, are impacts. Given a file that was only renamed, then it causes none; when it imports a changed file, then its own importer is an impact at distance 2, caused by the changed file only. Given a file that was renamed and edited outside any entity, one with the fallback reason `syntax-error`, and one that is `not-analyzed` in head, then the importers are impacts, the last in base only.
- **AC15** (FR-20, NFR-03) Given a chain of 11 dependents, then the first 10 are impacts, only the one at distance 10 is `truncated`, and there is one `IMPACT_DEPTH_LIMIT` for each revision that has the chain.
- **AC16** (FR-20, NFR-03, must not) Given a graph that is exactly 10 deep with nothing beyond it, then nothing is `truncated` and there is no limitation. The same holds when the entity at distance 10 is also used by a test file, by an entity that is already an impact at a smaller distance, or by the changed entity itself.
- **AC17** (FR-20, NFR-03, NFR-04) Given a changed entity with one dependent that has 5,001 dependents of its own, then there are 5,000 impacts, those left out at distance 2 are the ones with the largest IDs, the dependent at distance 1 is `truncated`, and there is an `IMPACT_ENTITY_LIMIT`; the input in another order gives the same result. Given 5,001 direct dependents of the changed entity, then 5,000 are kept, none is `truncated`, and the limitation is given. Given exactly 5,000, then neither is given. Given lower limits set by the caller, then those apply. Given a graph that exceeds both limits, with the entity limit reached first, then only `IMPACT_ENTITY_LIMIT` is given.
- **AC18** (FR-20, decision 0005) Given a class component whose `render` calls a changed helper, then `render`, the component and the page that renders it are impacts at distances 1, 2 and 3. Given an edit to `render` itself, then the component is an impact at distance 1 caused by `render`, and the page is one at distance 1 caused by the component. Given a changed constructor of an ordinary class, then the class and a function that creates it with `new` are impacts at 1 and 2. Given another method of that class changed, then neither the class nor that function is an impact.
- **AC19** (FR-20, FR-21) Given an entity that is affected at distance 1 in base and 3 in head, one in base only, and one in a renamed file, then `affected` has one entry for each with both IDs where they exist, the distances of each revision, and `direct` true for the first. Entries are grouped by layer and sorted as described.
- **AC20** (FR-20, NFR-06) Given a changed function with callers in two files, of which one has a syntax error around its call in head, then that caller is an impact in base and not in head, the other in both, and the head index holds the `PARSE_ERROR`.
- **AC21** (NFR-02, NFR-04) Given the same input with every list in another order, then the output is byte-identical as JSON. Every impact passes `ImpactSchema`. A marker string in the source of the changed and affected entities appears nowhere in the output. Given base equal to head, then all lists are empty.

## Known limitations

- When a constructor changes, code that only refers to the class, such as a type annotation, is also reported as affected. The same holds for a class component and any of its methods.
- `causedBy` does not show farther causes, and nothing says that they exist.
- When a file changes outside its named entities, everything that imports it is affected, step by step, even if only an import was added. The noise is measured at G2.
- A test helper that F02 does not give the role `test` is followed like production code.
- An object that is passed as a whole, such as `register(api)`, is not linked to its own methods, so a change in `api.get` does not reach the code that passes it.
- A project function called in a variable's declaration is called by the file (F04), so users of the variable are not reached.
- A link that F04 did not find is a missing impact. Only a reference with candidates gives a limitation.

## Open questions

None is BLOCKING.

1. **Decided:** the team accepted decision [0005](../../decisions/0005-class-member-links.md) on 2026-12-30, and SRS §3.3 now allows the `member` link.
2. Not blocking (F08, F12): whether an impact that is also a changed entity counts towards their totals. Each decides in its own spec.
3. Not blocking (G2): whether import-only edits of a file should spread. Kept as SRS §3.3 says. Recommended: measure on the two real projects, and change the SRS only if the noise is high.
4. Not blocking, but the approver decides: when both limits apply, only `IMPACT_ENTITY_LIMIT` is given, because FR-20 says to stop at the limits. The alternative walks the rest of the graph only to report the depth as well. Recommended: keep.

**Decided by the owner on 2026-12-30:** a changed entity can be an impact; `causedBy` holds the nearest causes by ID; the limits and `truncated` as written; one limitation for each changed or affected candidate; the combined list is engine-internal.

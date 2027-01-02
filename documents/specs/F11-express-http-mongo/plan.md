# F11 — Plan: Express, HTTP and MongoDB links

## Approach

- **Three pull requests, each useful alone** (spec, question 3): MongoDB with the replacing (T1–T10), Express (T11–T18), HTTP clients (T19–T26). They are built in this order, but a run always calls them as the spec says: Express, HTTP clients, MongoDB. A read or write inside an inline handler then finds the handler's entity.
- **One compiler program for each revision.** `resolveScripts` is split in two: `scriptContext(input)` builds the program, the follower, the position-to-entity join and the call classifier, and `linkScripts(context)` gives what F04 gives today. F11's resolvers get the same context. It lives as long as one revision is indexed, so base and head are never in memory together. All compiler calls stay in `resolve/`.
- **The compiler finds, Tree-sitter hashes.** F11 finds route calls, handlers and schemas with the compiler, and describes them as **additions**: kind, names, and offsets in the file. `scriptEntities` in `parse/` takes the additions of a file and gives all its entities again, with the new ones, the numbers (`#2`) and the hashes of what encloses them. The same function is used for the index, for a file renamed to another grammar, and for the detail kinds of F06, so the three cannot differ. Only files with additions are read again.
- **An endpoint is hashed from fragments.** Its hash covers pieces of several files. F11 keeps, for each endpoint, its method and path, the list of pieces and the files its path came through. F06 uses the list to hash again after a rename, and the files for the rule "A file that was not read". Both travel in `IndexedRevision`, beside the texts, and never reach an index or a report.
- **Replacing is a list of edits.** A resolver can return `edits`: entities put in the place of others, evidence taken out of a link, and unresolved references removed. One pure function in `pipelines/` applies them after each resolver. An edit that names something that is not there is `INVALID_STAGE_OUTPUT`, so a mistake cannot pass silently.

**Rejected:**

- A program of F11's own. It costs 9.5 s for each revision of GrowthBook and 24.6 s for LibreChat, and holds the sources in memory twice.
- Finding routes with Tree-sitter in F03. Whether `x.get('/a', f)` is a route depends on what `x` is bound to, often in another file, and a shared name is never enough.
- Letting a resolver return a whole new index. It is simpler to write, but nothing would show what was changed, and a lost link would not be noticed.

## Files

| Path | Change |
| --- | --- |
| `packages/engine/src/resolve/context.ts` | New. What `resolve-scripts.ts` builds today before it links |
| `packages/engine/src/resolve/static.ts` | New. "Static values" of the spec, with dynamic parts and alternatives |
| `packages/engine/src/resolve/owner.ts` | New. Which entity is the source of a use, inline handlers included |
| `packages/engine/src/resolve/mongo/` | New. Schemas and models, operations, lookups by name, documents, native driver |
| `packages/engine/src/resolve/express/` | New. Routers and mounts, route calls, arguments, middleware, inline handlers |
| `packages/engine/src/resolve/http/` | New. Clients, URLs and addresses, wrappers, matching, supertest, unsupported clients |
| `packages/engine/src/resolve/resolve-scripts.ts` | Takes a context. Its output stays the same. |
| `packages/engine/src/parse/script-entities.ts`, `parts.ts`, `parse-sources.ts` | Take additions |
| `packages/engine/src/pipelines/stages.ts`, `run-indexing.ts`, `index-repository.ts` | `edits` of a resolver, the shared context, additions and endpoint fragments in `IndexedRevision` |
| `packages/engine/src/pipelines/apply-edits.ts` | New. Applies `edits` |
| `packages/engine/src/change/same-grammar.ts`, `incomplete.ts`, `detect-changes.ts` | The rows for F06 in the spec |
| `packages/engine/src/version.ts` | 0.4.0, 0.5.0 and 0.6.0, one for each part |
| `fixtures/mern-orders/expected.json` | The `REQUESTS` row of `orders.test.ts`, in base and head (T24) |
| `documents/SRS01.md` §3.3 and AC-11, `decisions/0007` | The wording and the status Accepted, in the first pull request |
| Specs F03 to F09, M03, `contracts.md`, `CLAUDE.md`, README | The rows of "Changes to other specs", each in the part that makes it true |

## Contract changes

None. The kinds, types and details exist since F01. No decision record either: what is new here is inside the engine and can be changed later. Decision 0007 covers what users see.

## Before T1

1. Done on 2027-01-02: Bhaumik-05 approved the two changes to the spec (AC30 and choice 3), commit `94663bc`.
2. Done on 2027-01-02: Bhaumik-05 approved this plan, commit `7ce3208`.

`main` was merged into the branch on 2027-01-02, with the F03 and F04 change (pull request #59, engine version 0.3.1).

## Tasks

New tests are in `packages/engine/test/resolve/` unless a path is given: `mongo/`, `express/` and `http/`. Every task also keeps the existing tests passing.

**Part 1: MongoDB and replacing** (engine 0.4.0)

- [x] **T1** Measure before any F11 code. No product code. Test: none; the check is the two filled tables under "Measurements", and the stop rule. Covers: no criterion (spec, question 4)
  - **Time and memory** of GrowthBook and LibreChat: each stage, and one comparison of two revisions, each run alone. Memory is the peak of the whole process, with a heap limit of 6 GB.
  - **Requests that can be linked** in VRMS, idurar, GrowthBook and LibreChat. The throwaway prototype is written again outside the repository, and extended with the static values, addresses and matching of the spec. For each project it gives the requests outside tests, how many would be linked, and the reasons of the others. Requests that depend on a parameter are counted apart, with the number of their callers.
- [x] **T2** The shared context, with the output of F04 unchanged, and `edits` with their checks. A file on which a later resolver overflows is reported (choice 4). Test: `context.test.ts`, `packages/engine/test/apply-edits.test.ts`. Covers: AC29 (references follow a replaced entity), choice 4
- [x] **T3** Module-level schemas and models, and `USES_SCHEMA`. `runner index` on `mern-orders` then shows `OrderSchema` and `Order` with their kinds. Test: `mongo/entities.test.ts`, `mern-orders.test.ts`. Covers: AC19 (bound names, project classes named alike), AC29
- [x] **T4** Additions: schemas and models without a binding, `default`, `.schema`, and the hash of what encloses them. Uses of a module that exports a model are linked. Definitions on a parameter of the type `typeof import('mongoose')`. Test: `mongo/unbound.test.ts`, `mongo/typed-parameter.test.ts`, `packages/engine/test/parse/additions.test.ts`. Covers: AC19, AC30 (definitions)
- [x] **T5** Static values, and operations on models. Test: `static.test.ts`, `mongo/operations.test.ts`. Covers: AC21, AC26 (models)
- [x] **T6** Lookup by name, also on such a parameter. Test: `mongo/lookup.test.ts`, `mongo/typed-parameter.test.ts`. Covers: AC22, AC30 (lookups)
- [x] **T7** Documents. Test: `mongo/documents.test.ts`. Covers: AC23
- [x] **T8** Native driver and collections. Test: `mongo/driver.test.ts`. Covers: AC24
- [x] **T9** Comparison of schemas, models and collections: detail kinds, a file renamed to another grammar, a file that was not read. Test: `packages/engine/test/change/data-entities.test.ts`, `packages/engine/test/change/mern-orders.test.ts`. Covers: AC10 (collection), AC20, AC28 (schema, model)
- [x] **T27** A schema in a local `const` that is given to a `model` call of the same function. Then count the models of LibreChat's `data-schemas` that have their schema: 71 of 100 before, 99 after. The other one gets its schema from a function. Test: `mongo/local-schema.test.ts`, `packages/engine/test/change/data-entities.test.ts`. Covers: AC31
- [x] **T28** The files that a collection came through, recorded where the follower steps into another file, and handed over in `foundIn`. T17 reuses it for endpoints. Test: `packages/engine/test/change/data-entities.test.ts`. Covers: AC10 (collection: name, database, passed on)
- [x] **T29** Firestore: a chain of calls that starts at a Firebase package, and a test for each other case. Test: `mongo/driver.test.ts`. Covers: AC32
- [x] **T10** What holds for everything, for MongoDB; SRS, decision 0007, specs and `CLAUDE.md`. Measure GrowthBook and LibreChat again, and report the time and memory that F11 added. Test: `mongo/safety.test.ts`. Covers: AC27 (MongoDB), choice 4. **First pull request.**

**Part 2: Express** (engine 0.5.0)

- [x] **T11** Applications, routers, one level of mounts and a named handler, so that `mern-orders` has `POST /api/orders` `HANDLED_BY` `createOrder`. Test: `express/endpoints.test.ts`, `mern-orders.test.ts`. Covers: AC4 (simple cases), AC1 (server)
- [ ] **T12** All other forms of routers, mounts and paths, and what gives no endpoint. Test: `express/endpoints.test.ts`, `express/no-endpoint.test.ts`. Covers: AC4, AC5
- [ ] **T13** The argument table and the source of the uses in a route call. Test: `express/arguments.test.ts`. Covers: AC6
- [ ] **T14** Middleware registered with `use`. Test: `express/middleware.test.ts`. Covers: AC7
- [ ] **T15** Inline handlers, also as the source of reads and writes. Test: `express/inline.test.ts`. Covers: AC8
- [ ] **T16** When an endpoint has changed: fragments, a changed mount with an unedited function or method around the route call (choice 3), a renamed file. Test: `packages/engine/test/change/endpoints.test.ts`. Covers: AC9, AC28 (endpoint, inline handler)
- [ ] **T17** Endpoints behind a file that was not read, with the files recorded as in T28. Test: `packages/engine/test/change/endpoints-incomplete.test.ts`. Covers: AC10
- [ ] **T18** What holds for everything, for Express; only a server; documents. Measure and report as in T10. Test: `express/safety.test.ts`, `express/partial.test.ts`. Covers: AC25 (server), AC26 (Express), AC27 (Express), AC29 (new numbers), choice 4. **Second pull request.**

**Part 3: HTTP clients** (engine 0.6.0)

- [ ] **T19** fetch and Axios with a literal URL, the methods, and a match by equal segments, so that `mern-orders` is linked from the component to the schema. Test: `http/clients.test.ts`, `mern-orders.test.ts`. Covers: AC11, AC1 (client)
- [ ] **T20** All rules of matching, and ports. Test: `http/matching.test.ts`, `http/ports.test.ts`. Covers: AC14, AC15
- [ ] **T21** URLs from static values, Axios bases and alternatives. Then count the linked requests in all four projects; see "Riskiest assumption". Test: `http/urls.test.ts`. Covers: AC12
- [ ] **T22** The address table. Test: `http/addresses.test.ts`. Covers: AC13
- [ ] **T23** Wrappers. Test: `http/wrappers.test.ts`. Covers: AC16
- [ ] **T24** supertest, the new row of `expected.json`, and the final numbers of `mern-orders` in the tests of F05 to F09. Test: `http/supertest.test.ts`, `packages/engine/test/report/mern-orders.test.ts`, `packages/engine/test/report/cross-layer.test.ts`, `apps/runner/test/mern-orders.test.ts`. Covers: AC1, AC2, AC3, AC18
- [ ] **T25** Unsupported clients, and a client without a server. Test: `http/unsupported.test.ts`, `http/partial.test.ts`. Covers: AC17, AC25
- [ ] **T26** What holds for everything, with all three together; M03, README and `CLAUDE.md`. Measure and report as in T10. Test: `cross-layer-safety.test.ts`, `external-calls.test.ts`. Covers: AC26, AC27, choice 4. **Third pull request.**

**Coverage:** AC1 T11, T19, T24 · AC2 T24 · AC3 T24 · AC4 T11, T12 · AC5 T12 · AC6 T13 · AC7 T14 · AC8 T15 · AC9 T16 · AC10 T9, T17, T28 · AC11 T19 · AC12 T21 · AC13 T22 · AC14 T20 · AC15 T20 · AC16 T23 · AC17 T25 · AC18 T24 · AC19 T3, T4 · AC20 T9 · AC21 T5 · AC22 T6 · AC23 T7 · AC24 T8 · AC25 T18, T25 · AC26 T5, T18, T26 · AC27 T10, T18, T26 · AC28 T9, T16 · AC29 T2, T3, T18 · AC30 T4, T6 · AC31 T27 · AC32 T8, T29

## Choices that fill gaps in the spec (approving the plan approves them, except choice 3, which is now a change to the spec)

| # | Choice | Alternative | What it affects |
| --- | --- | --- | --- |
| 1 | **Numbers between the parts.** After parts 1 and 2 the real `mern-orders` gives numbers between those of today and those of the spec. Each part works them out by hand in the tests. The specs of F07, F08 and F09 change once, in T24. | Keep all three parts on one branch and merge once | `main` and the tests of F05 to F09 until part 3 is merged. The alternative gives one very large pull request, against question 3 of the spec. |
| 2 | **The engine version rises in each part**: 0.4.0, 0.5.0, 0.6.0. | Raise it once, in part 3 | Reports and indexes name their version (NFR-04). With the alternative, different indexes would carry the same version. |
| 3 | **Same text in both revisions.** The spec says that such a file is not `modified` when only its own tokens differ. The same goes for a function or method in it that holds the route call, as in `module.exports = (app) => { app.get(…) }`. | Only the file, as the spec says word for word | F06, and through it impacts and scores. Now in the spec. With the alternative, a mount that is edited in one file reports an unedited function or method of another file as changed. |
| 4 | **A file that overflows the compiler's stack** is left out by F11 as it is by F04, keeps what F03 gave, and **is always reported**; see below. | Stop the run with an error | Very deeply nested files only. Their links, routes and models are missing. |
| 5 | **Two ways to one target.** A function that writes to a model through an import and through a lookup by name has one `WRITES` link, which is `inferred`, because F05 keeps the weaker status. | Keep `resolved` when one of the ways is | Whether impacts through that function are marked `inferred`. The alternative changes the merge rule of F05, for all links. |

**How choice 4 is reported.** F04 gives such a file one `PARSE_ERROR` with its path and no range: "The file is nested too deeply to be analyzed." When a file first overflows in a resolver of F11, it is left out in the same way: the context is built again without it, and F04 and F11 run again, because a compiler that has overflowed can give wrong types. So the file gets the same `PARSE_ERROR`, once, and no half of its links stays. Tests: `context.test.ts` (T2) with a resolver that overflows on one file, which checks the `PARSE_ERROR`, the entities of F03, and that other files keep their links. `mongo/safety.test.ts` (T10), `express/safety.test.ts` (T18) and `cross-layer-safety.test.ts` (T26) do it with real nested sources.

## Spec amendment A1 (accepted by the owner and approved by Bhaumik-05 on 2027-01-02)

**A `mongoose` that is passed as a parameter with the type `typeof import('mongoose')`** counts as the package. It is AC30 in the spec, built in T4 (definitions) and T6 (lookups).

- **What it gives:** LibreChat has 97 definitions, 96 of them with such a parameter, and 923 lookups outside tests, at least 900 of them with one. Without A1, 16 lookups would be read, and all 16 would be `unknown-model`, because the definitions are not found. With it, 916 lead to exactly one model. VRMS, idurar and GrowthBook do not write this.
- **Where the numbers come from:** not from T1. A throwaway script read the syntax of the LibreChat files at commit `94707095c4` on 2027-01-02, without F04's follower. It took a name as `mongoose` by the import, `require` or parameter around it, and looked for a definition with the same registered name, first in the package and then in the repository. The 916 are the 16 lookups through an import or `require` and the 900 through a plain parameter of this type. Of the other 7, 5 destructure a `mongoose` of this type. AC30 covers them, but the script did not count them. So 916 is an estimate. T6 measured the package `data-schemas` alone, without its tests: 906 of its 914 lookups lead to exactly one model, and the names of the other 8 are computed. T10 gives the number for the whole project.
- **Risk:** small. A wrong type would be an error of the TypeScript compiler in that project.

## Spec amendment A2 (accepted by the owner and approved by Bhaumik-05 on 2027-01-02)

It closes follow-ups 3 and 4, and writes down a rule that T8 already has. T27 to T29 build it, before T10, so that the first pull request does not merge with a known false "deleted". Nothing is renumbered.

1. **A schema in a local `const`** (AC31). A syntax search of five projects, without tests and type files, found it only in LibreChat `94707095c4`: 33 local schemas are given to a `model` call, all of them a `const` and each to one model of the same function. So the rule for two models is for completeness. Most are followed by `schema.index(…)` and `applyTenantIsolation(schema)`.
2. **A collection behind a file that was not read** (AC10). The engine of today gives a false `deleted` in three samples: a syntax error in the constant that holds the name, in a file that only passes the name on, and in a file that only passes the collection on. **Size:** moderate. Every step into another file goes through one `resolve` function that the followers share, so the files are recorded there. The risk is a result that is kept from an earlier use and not followed again; T28 tests a second use of the same name and of the same collection. If it needs changes throughout the follower, T28 stops and asks.
3. **Firestore** (AC32). T8 leaves it out when `x` is what the package gives directly or through bindings. A chain of calls such as `admin.app().firestore()` is new.

## Experiments (throwaway, outside the repository, 2027-01-01)

A prototype followed routers, mounts and models in four real projects with F04's program and follower. Two or three runs shared the computer, so the times are too high, and only good for comparing stages.

| Question | Result |
| --- | --- |
| Do both parsers give a route call, a `model` call and their arguments the same offsets? | Yes, for all 7,421 nodes of the four projects |
| What does reading these files a second time cost? | At most 0.1 s: 25 files in VRMS, 72 in idurar, 106 in GrowthBook, 90 in LibreChat |
| What does a second compiler program cost? | VRMS 0.5 s, idurar 0.5 s, GrowthBook 9.5 s, LibreChat 24.6 s |
| What does looking for routes, models and requests cost? | VRMS 0.1 s, idurar 0.2 s, GrowthBook 2.7 s, LibreChat 10.3 s |
| How many route calls lead to an application? | VRMS 58 of 62, idurar 70 of 70, GrowthBook 713 of 713, LibreChat 625 of 708. The prototype did not follow functions that return a router. |
| Are route paths static? | Literal in 62 of 62 calls in VRMS, 59 of 70 in idurar and 712 of 713 in GrowthBook. The other 11 of idurar are templates in a function that a loop over its entities calls. |
| Are request URLs static? | VRMS: 36 of 82 start with literal text, and others come from class fields and constants. idurar: 21 of 27 are a value followed by something. GrowthBook: 2 of 47 are literal. T1 counts 27, because calls of its own `fetch` function are callers of a wrapper. |
| Are models found? | VRMS 10 `model` calls, idurar 98, GrowthBook 43, LibreChat 0. See amendment A1 for the reason. |
| How long does LibreChat take? | Parsing got through 4,340 of 10,000 files in 60 s. F04 on it was not measured. |
| How much memory does LibreChat take? | 3.9 GB of heap were in use after the prototype. That is no peak: it ran without F03 and F04, so the real number is higher. |

**What the rules of the spec will not find in these projects.** All of it is missing links, none is a false one:

- **LibreChat:** its paths start with `BASE_URL`, a `let` that is assigned again, so 121 templates in `api-endpoints.ts` are `computed-path`. Its models are made by functions that get `mongoose` as a parameter (amendment A1).
- **GrowthBook:** its client calls `apiCall`, which comes out of a React context (`useAuth()`), 662 times. F04 does not follow that.
- **idurar:** its create, read, update and delete routes come from a loop, so they are `computed-route-path`.

## Measurements

**Time and memory** (filled by T1, and after each part by T10, T18 and T26, on the same commits and computer)

| Task | Project | Files | Snapshot | Parse | F04 | F11 | Comparison | Peak memory | F11 added: time | F11 added: memory |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T1, battery | GrowthBook | 5,312 | 25.7 / 21.2 | 98.7 / 57.5 | 123.8 / 42.7 | – | 378 s | 4,227 MB | – | – |
| T1, mains 1 | GrowthBook | 5,312 | 10.5 / 11.6 | 36.8 / 54.0 | 113.7 / 127.8 | – | 371 s | 3,246 MB | – | – |
| **T1, mains 2: baseline** | GrowthBook | 5,312 | 20.4 / 19.7 | 76.3 / 78.8 | 102.2 / 116.4 | – | **431 s** | **3,507 MB** | – | – |
| T1, battery, then mains | LibreChat | 10,000 | 26.4 / 57.4 | 125.1 / 185.6 | 247.6 / 344.4 | – | 1,022 s | 6,288 MB | – | – |
| **T1, mains: baseline** | LibreChat | 10,000 | 49.3 / 54.5 | 158.6 / 177.2 | 319.1 / 309.7 | – | **1,097 s** | **6,277 MB** | – | – |
| T1, mains, Node's own heap limit | LibreChat | 10,000 | 25.8 / – | 93.9 / – | out of memory | – | – | – | – | – |
| **T10, mains** (MongoDB) | GrowthBook | 5,312 | 11.4 / 10.5 | 36.2 / 35.5 | 48.0 / 41.8 | 4.5 / 4.2 | **200 s** | **4,100 MB** | **8.7 s** | 593 MB |
| **T10, mains** (MongoDB) | LibreChat | 10,000 | 26.1 / 45.9 | 94.9 / 167.6 | 135.7 / 294.1 | 24.2 / 14.8 | **830 s** | **6,395 MB** | **39.0 s** | 118 MB |

**"F11 added: time" is timed directly**, not taken from the totals, which vary by 60 s between equal runs. T10, T18 and T26 put a timer around each piece of work of F11, in base and head, and add them up: the resolvers, applying `edits`, reading files with additions again, and hashing endpoints again in the comparison. The F11 column gives it for base / head. Work that F11 causes elsewhere, such as more links to trace, is not in it; the comparison time beside it shows when that is large. "F11 added: memory" is the peak memory minus that of the baseline row, because memory cannot be timed this way. Each pull request of a part gives both numbers.

**How T1 measured** (2027-01-02, engine 0.3.1, Node 24.19, Intel Core Ultra 5 228V, 32 GB):

- **Commits:** GrowthBook `e10a27e8` and LibreChat `94707095c4`, each against its parent. "Files" are those the engine parses. Stages are seconds for base / head. The comparison is everything that `runner analyze` does, except writing the report.
- **Memory** is the largest physical memory of the whole process (`maxRSS`), not of the heap alone. The heap limit was `--max-old-space-size=6144`, except in the last row, where Node chose 4,288 MB. The largest heap seen at the end of a stage was 3,258 MB for GrowthBook and 5,757 MB for LibreChat.
- **Noise:** two runs of the same commits on mains differ by 60 s, so the time that F11 added is timed directly. Some Git commands and file searches ran beside both GrowthBook runs on mains, and short ones beside LibreChat.
- **Base and head:** the base was twice as slow as the head in the run on battery only. On mains the head was slower, by 8% to 20%, so it is no property of the base, and its cause was not looked for.
- **Without a higher heap limit** LibreChat was run twice. Both runs ended in F04 of the base with exit code 134. The second printed Node's "JavaScript heap out of memory"; the error text of the first was not kept.

**How T10 measured** (2027-01-02, engine 0.4.0): the same commits, computer, Node version and heap limit as T1.

- **The shorter totals are no gain of F11.** Reading and parsing, which F11 does not change, took about half as long as in T1, so the computer was faster. GrowthBook took 200 s with F11 and 431 s without it. Only the time that F11 added can be compared.
- **F11 added** is the MongoDB resolver and the applying of its `edits`, in base and head. The edits were applied a second time to time them, so the peak memory holds that copy too. No script was renamed to another grammar in these commits, so nothing was read again in the comparison.
- **The memory is rough.** The runs of GrowthBook in T1 differ by 981 MB (3,246 to 4,227 MB), more than the 593 MB here, and its peak was reached while the report was made, not in F11.
- **The output of F04 has the same counts** of entities, links and unresolved references as in T1, for both projects.
- **Found in head:** GrowthBook has 44 schemas, 44 models and 48 collections, with 480 reads and 659 writes. LibreChat has 19, 47 and 72, with 363 and 468. The file limit leaves out a part of LibreChat.

**Result of T10: no stop rule was hit.** LibreChat is still above 600 s and 6 GB, as it was before F11.

**Client requests outside tests** (estimated by T1, counted by T21 and T26)

| Task | Project | Requests | Linked | In a wrapper (callers) | Other reasons |
| --- | --- | --- | --- | --- | --- |
| T1 | VRMS | 74 | **58 (78%)** | 25 (10 callers, 5 linked) | 7 foreign host, 5 letter case, 3 `relative-path`, 1 `unknown-base-url` |
| T1 | idurar | 27 | 5 (19%) | 20 (108 callers, 40 linked) | 21 `computed-path`, 1 foreign host |
| T1 | GrowthBook | 27 | 8 (30%) | 12 (176 callers, 1 linked) | Mostly `computed-path` and foreign hosts |
| T1 | LibreChat | 101 | 0 | 52 (570 callers, 0 linked) | Mostly `computed-path`: the start of the URL cannot be read |

A request is a call of a client outside tests. It counts as linked when it gives at least one link: its own, or that of one of its callers. All four are at the heads that F13 pins. Without the foreign hosts, VRMS has 58 of 67.

**Result of T1: no stop rule was hit.** GrowthBook stays under 540 s, and the estimate for VRMS is above half. LibreChat is above 600 s and 6 GB before any F11 code; see [follow-ups.md](follow-ups.md), item 2.

**How good the estimate is.** All 58 endpoints and every link of VRMS, the links of idurar and the 8 linked requests of GrowthBook were compared with the sources by Claude Code, not by a developer. None was false. Ports are not used, and limitations are not made.

**What T1 found that the spec does not settle.** Each needs a decision of the owner before part 3 (T19). The table above uses the reading in the second column.

| Question | Used in T1 | Effect |
| --- | --- | --- |
| An Axios base is set, and the URL starts with an environment value, as in `axios.post(API_BASE_URL + 'logout')`. Is that a host of its own? | No, it is joined to the base, which gives `computed-path` | idurar: 5 linked requests. With yes, 10. |
| Should paths be matched without regard to letter case, unless the application or router turns on case-sensitive routing (`app.enable('case sensitive routing')`, or `caseSensitive` of `Router`), as Express does? **Recommended: yes.** It changes "Matching" and AC15, where `/Users/admins` has no match today. | Case counts | VRMS: 5 requests that work are not linked, such as `/api/recurringEvents` to `/api/recurringevents`. |
| A request with a repeated slash or one at the end, as in `/api/events//${id}`. The spec says only for endpoints that these are dropped. | They are dropped | VRMS: 3 links with a repeated slash, 6 with one at the end |
| `Object.assign(env, json)` changes a member. Does that count as assigning it? | No, so `env.apiHost` is read as `''` | GrowthBook: 7 of its 8 linked requests rest on it. They are right, but the value that was read is not. |
| `fetch` that a function gets as a parameter | No client | VRMS: 8 more requests in `backend/workers` are not seen. With them, 58 of 82 are linked (71%). |
| A wrapper without callers: AC16 says `computed-path`, and "Wrappers" says "reported as usual" | As usual, so `/api/users/${id}` is linked | VRMS: 13 links |

**The limits** are in SRS §5.1, "Default Limits", and NFR-03 asks that they are enforced and that each one reached is reported:

> | Source files per revision | 10,000 |
> | Size of one source file | 1 MB |
> | Total time of one analysis | 10 minutes |
> | Memory of the engine process | 6 GB |

The SRS names no other repository size for the time and the memory, so they hold for a revision of up to 10,000 source files.

| Limit | LibreChat (commit `94707095c4`, 2026-12-24) | Inside? |
| --- | --- | --- |
| 10,000 files | 10,526 files of the six types, 5,698 without tests. F02 kept exactly 10,000 and skipped the rest. | **No.** `FILE_LIMIT_REACHED`, and the last files by path are missing |
| 6 GB (6,144 MB) | 6,277 and 6,288 MB for a comparison, measured by T1 | **No** |
| 10 minutes | 1,022 and 1,097 s for a comparison, measured by T1 | **No** |

Node's own heap limit is 4.5 GB on the computer used, below the 6 GB of the SRS, and the runner does not raise it. So a large project can end with an out-of-memory error inside the limits. T1 ran with a limit of 6 GB. Without it, LibreChat ends in that error. Raising it in the runner is no part of F11; see [follow-ups.md](follow-ups.md), item 1.

**Stop rule**, for T1 and for the measurement after each part. F09 measured 487 s for a comparison of GrowthBook, which has 5,322 files and is inside the limits.

| Measured | What happens |
| --- | --- |
| Comparison of GrowthBook above 540 s | **F11 stops**, and the owner decides how to go on |
| Comparison of LibreChat above 600 s or 6 GB | It is an existing problem of the engine. It is written to `follow-ups.md` with the numbers, and **F11 continues**. |

When LibreChat is inside these limits in T1 and above them after a part, the item in `follow-ups.md` says that F11 caused it, and how much it added. F11 still continues.

## Notes on testing

- Expected endpoints, hashes that must or must not change, and numbers are written by hand, never taken from the output.
- Every rule gets a test that must not give a link, beside the one that must.
- F04's whole test folder runs after T2 without an edit: that is the proof that the split changed nothing. Its AC1 test calls `resolveScripts` alone and keeps the three extra rows.
- The offsets are tested with a byte order mark, CRLF and characters outside the basic plane.

## Riskiest assumption

**That enough requests in real projects have a URL that can be read.** The goal of F11 needs the link from the client to the endpoint, and it is the last part and the one with the most rules. The experiments say that VRMS will be linked well, idurar partly, and GrowthBook and LibreChat hardly at all.

It is tested twice:

1. **T1 estimates it** for all four projects, before any code. When the estimate for VRMS is below half, the owner can change the spec before part 3 is built.
2. **After T21, the real count** for all four projects goes into the table, with the reasons. When fewer than half of the requests outside tests in VRMS are linked, stop before T23 and change the spec for the most common reason. The other three are reported and do not stop the work, because the experiments already show why they are low.

Raising the number by guessing is not an option: a false link is worse than a missing one.

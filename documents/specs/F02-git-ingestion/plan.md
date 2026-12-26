# F02 — Plan

## Approach

The stage types change first, in one commit that also makes `runIndexing` await. Then a thin path runs end to end: `readSnapshot` on `mern-orders` straight into F03's `parseSources`, with every role still `unclassified`. Skips, manifests, roles and configuration files are added to it one at a time. Differences come last, because nothing in the snapshot needs them.

- **One Git runner**, `git/run.ts`, used by every function. It takes an argument list, removes the caller's `GIT_*` variables (moved from `resolve.ts`), and adds `-c core.fsmonitor=false`, `-c core.hooksPath=<empty folder>`, `--no-replace-objects` and `GIT_NO_LAZY_FETCH=1`. The last two are not in the spec: a replace ref would give text that does not match `contentHash`, and a partial clone would otherwise use the network.
- **Snapshot.** `ls-tree -r -z --long --full-tree` gives mode, object ID, size and path in one call. One `cat-file --batch` process then streams the contents that are needed. Skipping is decided before anything is read.
- **Roles** reuse F03: `loadParsers`, `parseRepaired` and `importsOf` (`parse/records.ts`) already find all five import forms. Only the two Mongoose signals need a new walk. The rules are a pure function over imports, signals, path and package, so AC5 to AC7 are table tests.
- **Differences** run in a temporary empty bare repository whose `objects/info/alternates` points at the real one. The repository's configuration and attributes therefore do not exist for that command. For the diff commands only, the machine's are shut out too: `GIT_CONFIG_GLOBAL` and `-c core.attributesFile` name an empty file in the temporary folder, and `GIT_CONFIG_NOSYSTEM=1` and `GIT_ATTR_NOSYSTEM=1` are set. The other commands keep the global configuration, because `safe.directory` is there. `--raw -z` gives status and paths. A second call with `-p -U0` gives hunks, counts and "binary", matched to the raw entries by position.

**Rejected:** running `diff-tree` in the repository itself with flags. It is simpler, but no flag turns off `.git/info/attributes`, which changed a text diff to "binary" in the experiment, so two copies of one repository could give different results (NFR-04). **Rejected:** a second import scanner for F02, which would drift from F03's.

## Tools

Tried on 26 December 2026 in throwaway repositories outside this one, on Windows with Git 2.56 and Node 24.12. Not tried on Linux; CI does that.

| Question | Result |
| --- | --- |
| Does a hostile `.git/config` run anything? | **Yes.** `diff-tree` runs `core.fsmonitor`, even with `--no-ext-diff --no-textconv`. `ls-tree`, `cat-file`, `merge-base` and `rev-parse` do not. With `-c core.fsmonitor=false` nothing runs. So AC17 tests something real. |
| Does local configuration change a diff? | `.gitattributes` on disk, `.git/info/attributes`, `core.bigFileThreshold` and `core.quotePath` do. From the empty repository the output is the same as the clean one with all of them set. |
| Do the user's and the system's settings still reach the empty repository? | **Yes, without more.** A user attributes file (`~/.config/git/attributes`, also through `XDG_CONFIG_HOME`), a global `core.attributesFile`, and a global or system `core.bigFileThreshold` each turned a text diff into "binary". The three variables alone miss the user attributes file, and `-c core.attributesFile` alone misses `core.bigFileThreshold`. With all four, every case gave the text diff. `GIT_ATTR_NOSYSTEM` itself was not tried, because the system attributes file is in the Git installation. |
| Does the empty repository work in general? | Yes for SHA-1, SHA-256 (it must be created with the same `--object-format`), a linked worktree, and paths with spaces and `é`. |
| Raw entries against patch sections | Same order, one section each, **except** a change of type (`T`), which has two. Those always involve a symlink or submodule, so their hunks are dropped anyway. |
| Can file content fake a patch header? | No. With `-U0` every content line starts with `+`, `-` or `\`. |
| Replace refs | `cat-file` returns the replacement text under the original ID. `--no-replace-objects` stops it. |
| Shallow clone with no shared commit | `merge-base` exits 1 with no output; `rev-parse --is-shallow-repository` says `true` (AC19) |
| Speed, 10,000 files, 27 MB | `ls-tree` 0.1 s, `cat-file --batch` 0.3 s |
| F03's `importsOf` | Finds `import type`, bare import, `export * from`, `require`, `import()` and `import x = require()`. `model<T>(…)` and `new mongoose.Schema<T>(…)` are ordinary call and `new` nodes. 200,000 nested parentheses do not crash it. |
| **Stage-type change, on a copy of this repository** | Types alone: `tsc` fails in `run-indexing.ts` and three test files. With all five files of T1 changed, `pnpm check` passes (874 tests). |
| `rmSync` under a path with `é` | **Deletes nothing and reports no error** (Node 24.12, Windows). Temporary folders need a removal that is checked. |

## Files

| Path | Change |
| --- | --- |
| `packages/engine/src/pipelines/stages.ts` | F05's file. `folder`, `configFiles`, `ConfigFile`, snapshot may return a promise |
| `packages/engine/src/pipelines/run-indexing.ts` | F05's file. Async; awaits the snapshot |
| `packages/engine/test/run-indexing.test.ts`, `test/build-graph.test.ts`, `test/helpers/from-expected.ts` | F05's tests. Await, `folder`, `configFiles` |
| `packages/engine/src/git/run.ts` | New. The Git runner, synchronous and streaming |
| `packages/engine/src/git/resolve.ts` | Uses `run.ts`; `resolveCommit` behaves as before |
| `packages/engine/src/git/revisions.ts` | New. `resolveRevisions` |
| `packages/engine/src/git/paths.ts` | New. File type, config names, code-unit order, package of a path |
| `packages/engine/src/git/snapshot.ts` | New. `readSnapshot` |
| `packages/engine/src/git/skip.ts` | New. Skip reasons and limits |
| `packages/engine/src/git/manifests.ts` | New. JSON reader, dependencies, package layers, shared packages |
| `packages/engine/src/git/signals.ts`, `roles.ts` | New. Imports and Mongoose signals of a file; the role rules and module sets |
| `packages/engine/src/git/config-files.ts` | New. Follows `extends` and `references` |
| `packages/engine/src/git/diff.ts` | New. `readDiff` |
| `packages/engine/src/index.ts` | Exports the three functions and their types |
| `packages/engine/test/helpers/git-repo.ts` | New. Builds a repository with `git fast-import`, which can write symlinks, submodules and modes on Windows |
| `packages/engine/test/git/` | New. The tests named below |
| `CLAUDE.md` | Layout table (T10) |

Not touched: `assemble-index.ts` (it already ignores what it does not know), `index-repository.ts` and `apps/runner`. `indexRepository` does not call `runIndexing` yet, so it stays synchronous. F05 T9 wires in the real stages.

## Contract changes

None in `packages/contracts`. The stage types are engine-internal, but they are F05's and F04 builds on them, so **T1 goes in its own small pull request, reviewed by Bhaumik, and merges first**.

## AC18 and the F05 revision

AC18 has two halves. The `parseSources` half is F02's alone (T3). The `runIndexing` half waits on "the F05 revision", which is two things:

| Part | Who | When |
| --- | --- | --- |
| The code: `runIndexing` awaits, types and helpers change | F02, T1 | Now. It cannot wait: `pnpm check` fails between the type change and the await. T1 also adds the two test doubles, so this half has a test from the first commit. |
| The text of the F05 spec (async, `folder`, `configFiles`, AC14, question 7) | Bhaumik, as owner | Before F02 is Verified. T10 checks it. |

F05's `parse` stage stays synchronous here. Making it async (F04 change 1) belongs to F05 and touches the same function, so agree with Bhaumik that T1 goes first. If the F05 revision lands with its own code before T1, T1 shrinks to `configFiles` and the two test doubles.

AC18 is ticked only when both parts are on `main`. If the F05 text is missing at `/cs-verify`, AC18 is reported as **not met**, not skipped.

## Readings of the spec

The spec is open or disagrees with itself here. The plan uses these readings. **Approving the plan approves them**; none changes a criterion.

| Point | Reading |
| --- | --- |
| Evidence of a config file: "Evidence" says `filename:tsconfig*.json`, AC5 says `filename:<name>` | AC5: `filename:tsconfig.app.json` |
| An `extends` target with a config name that is oversized: "skipped, silent" or `CONFIG_NOT_READ` | Both `FILE_TOO_LARGE` and `CONFIG_NOT_READ`. Every other skip reason is silent. |
| "In lower case" for config names and `.min.js` | An exact, case-sensitive match. Only `fileType` is lowercased. |
| AC16, "committed in another order" | One commit whose files are written in another order. Several commits would change `commitSha`, which is part of the result. |
| Git fails in a way the spec does not list, such as a corrupt object | A new code `GIT_FAILED`, with no path or Git text in the message (NFR-10) |
| `readSnapshot` or `readDiff` is given something that is not a commit | `INVALID_REVISION`, through `resolveCommit` |

## Tasks

Each task is one commit and leaves `pnpm check` passing. T1 is its own pull request.

- [x] **T1** Stage types and `runIndexing`, in one commit because no smaller part passes `pnpm check`: `packages[].folder`, `configFiles`, `ConfigFile`, a snapshot that may be a promise, `await` in `runIndexing`, and F05's three test files. F05's AC13 and AC14 keep their assertions and are only awaited. New tests: a snapshot double that returns a promise and one that returns a value give the same index; a rejected promise stops the run with the same error; a marker in `configFiles` does not reach the index. Test: `packages/engine/test/run-indexing.test.ts`. Covers: AC18 (`runIndexing` half), AC13 (configuration text)
- [x] **T2** `git/run.ts`, `resolveRevisions` and the test helper `git-repo.ts`. F01's tests pass unchanged. Test: `packages/engine/test/git/revisions.test.ts`. Covers: AC1, AC2, AC19
- [x] **T3** `readSnapshot`, thin and end to end: tree, order, `fileType`, `contentHash`, package folders, text as stored. Roles are `unclassified` until T6. `mern-orders` goes through `parseSources` and gives its 13 `file` and `document` entities. Test: `packages/engine/test/git/snapshot.test.ts`. Covers: AC11, AC18 (`parseSources` half)
- [x] **T4** Skip reasons, their order, both limits and their limitations. Test: `packages/engine/test/git/skip.test.ts`. Covers: AC8, AC9
- [x] **T5** The JSON reader, manifests, package layers and the other limitations: `CONFIG_NOT_READ`, `INVALID_UTF8`, `DUPLICATE_PACKAGE_NAME`, `UNSUPPORTED_FILE_TYPE`, `NO_SUPPORTED_FILES`. Test: `packages/engine/test/git/manifests.test.ts`. Covers: AC10 (all but the invalid UTF-8 `tsconfig.json`), AC6 (names and package layers)
- [x] **T6** Signals and the ten role rules with their evidence. AC5 is a table test with its rows copied from the spec. Test: `packages/engine/test/git/roles.test.ts`. Covers: AC5, AC6, AC7
- [x] **T7** Configuration files: `extends`, `references`, cycles, depth. The snapshot is now complete, so the `mern-orders` table is checked in full, typed in from the spec. Test: `packages/engine/test/git/config-files.test.ts`, `packages/engine/test/git/mern-orders.test.ts`. Covers: AC12, AC4, AC10 (the rest), AC13
- [x] **T8** `readDiff` in the empty repository, with `CONFIG_CHANGED`. The number of patch sections must match the raw entries, or the run stops with `GIT_FAILED` instead of giving hunks to the wrong file. The temporary folder is gone afterwards, also after an error and under a path with `é`. Test: `packages/engine/test/git/diff.test.ts`. Covers: AC3, AC14, AC15
- [x] **T9** The hostile repository and determinism, over all three functions. The hostile test first shows that a plain `git diff-tree` in that repository does write the marker, so it cannot pass by testing nothing. Two copies that differ in `.git/info/attributes` give the same diff. So does one repository read with a clean home folder and with one that has `*.ts binary` in `.config/git/attributes` and `core.bigFileThreshold = 1` in `.gitconfig`; the test points `HOME`, `USERPROFILE` and `XDG_CONFIG_HOME` at temporary folders, and first shows that a plain `git diff-tree` there does say "binary". Test: `packages/engine/test/git/safety.test.ts`, `packages/engine/test/git/determinism.test.ts`. Covers: AC16, AC17
- [ ] **T10** The layout table in `CLAUDE.md`, and the check that the F05 spec revision is on `main`. If it is not, this task stays open and F02 is not Verified. Test: `pnpm check` on a clean checkout. Covers: AC18 (closes it)

## Riskiest assumption

That a diff run from an empty repository with borrowed objects always equals the diff of the real one. It held in every case tried, but only on Windows with one Git version. It could fail for a repository that itself borrows objects through a relative path, such as a `--shared` clone; that would be a `GIT_FAILED` error, not a wrong result. T8 runs on Linux and Windows in CI. If it fails there, the fallback is `diff-tree` in the repository with `-c core.fsmonitor=false` and the other flags, and `.git/info/attributes` becomes a known limitation.

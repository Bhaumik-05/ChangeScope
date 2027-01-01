# F02 — Git: revisions, files, snapshots, diffs

**Status:** Shipped <!-- Draft → Approved → Planned → Building → Verified → Shipped -->
Approved: spec, Bhaumik-05, 2026-12-26
Approved: plan, dhruvrajsinh9765, 2026-12-26
**Requirements:** FR-05, FR-06, FR-07 (local repositories). FR-08 is F12's; the remote parts of FR-05 are out of scope (see below). Touches NFR-01, NFR-03, NFR-04, NFR-06.
**Depends on:** F01 (Verified). F03 (Shipped) fixes the shape of its input. F02's own code needs no other feature. AC18 also needs the F05 revision listed under "Changes to other specs" (an awaited snapshot stage), so that criterion is checked when it has landed.
**Owner:** Dhruvraj

## Goal

Given a local repository and a revision, the engine returns the files of that revision with their types, packages, roles and layers, the text of the files the parser reads, the configuration files the resolvers read, and every skipped file with its reason. Given two revisions, it returns the merge base and the files and lines that changed. Nothing is checked out or executed.

## In scope

- Revision resolution to a full commit SHA, and the merge base of two revisions (FR-05, FR-07)
- Enumerating the tracked files of one commit and reading their contents from Git (FR-06, FR-07)
- File type, package, role, role evidence, layer, content hash and skip reason of each file (FR-06)
- The input of F03: `ParsableFile` and the package folders with their layers
- The path and text of `package.json`, `tsconfig*.json`, `jsconfig*.json` and the files they reach by `extends` or `references`, for F04
- The text of the Jest and Vitest configuration files, for F09, and the test files that F09 finds with it
- Git differences between the effective base and the head: status, rename at 50%, line counts and hunks (FR-07)
- Limitations for what is skipped, unsupported or not read (NFR-06), and for changed manifests and compiler settings (FR-07)
- The revised `SnapshotResult` and `Stages.snapshot` types of `pipelines/stages.ts`

## Out of scope

- **Cloning a remote repository, Git credentials and fetching a fork's pull request reference.** FR-05 names them, and F02 does not do them. F17 (hosted storage, worker) and F18 (repositories, access) are the natural owners. **`ROADMAP.md` does not list these for any feature**, so nobody owns them yet. See open question 1.
- Historical metrics: churn, file age, contributors (FR-08, F12)
- Deciding which entities changed, and renames of entities (F06). F02 reports files and lines only.
- Parsing for entities, imports and exports (F03). F02 reads module specifiers itself only to decide a role (below).
- Resolving imports, aliases or `extends` as modules (F04). F02 only finds which configuration files to hand over.
- Reading workspace globs (`workspaces`, `pnpm-workspace.yaml`). A package is a folder that holds a `package.json`.
- Changes to `packages/contracts`

## Behaviour

### Nothing is run

Git is called with an argument list, never through a shell, with the `GIT_*` variables removed (as `resolveCommit` does). Files are read with `git cat-file`, which applies no filter or text conversion. Differences use `--no-ext-diff` and `--no-textconv`. Nothing is checked out. No file of the repository is executed, installed or imported, and `package.json` and `tsconfig` files are read as text data (NFR-01, `quality.md`).

### Revisions (FR-05)

`resolveCommit(path, ref)` of F01 stays as it is. F02 adds `resolveRevisions(path, baseRef, headRef)`, which returns `requestedBaseSha`, `effectiveBaseSha` and `headSha`, named as in `report-types.ts`. The effective base is the merge base of the two commits (`git merge-base`; SRS FR-07, Assumption A1). If the requested base is already an ancestor of the head, the two base SHAs are equal.

| Failure | Error code |
| --- | --- |
| Git not installed | `GIT_NOT_FOUND` (exists) |
| Path is not a Git repository | `NOT_A_REPOSITORY` (exists) |
| A ref that does not name a commit, or starts with `-` | `INVALID_REVISION` (exists) |
| The two commits share no ancestor, including a shallow clone that lacks it | `NO_MERGE_BASE`, a new code; the message says whether the repository is shallow |

### Files of one revision (FR-06)

`readSnapshot(path, commitSha, options?)` is asynchronous. It enumerates every entry of the commit's tree (`ls-tree -r`), so only tracked files appear. It returns a `SnapshotResult` (below).

**`SourceFile` fields**

| Field | Value |
| --- | --- |
| `path` | Slash-separated, relative to the repository root, as Git stores it. Spaces and non-ASCII characters are kept. A file whose path is not valid UTF-8 is not a `SourceFile` (see "Paths that are not UTF-8"). |
| `fileType` | The text after the last dot of the file name, in lower case, **without the dot**: `ts`, not `.ts`. `d.ts` files are `ts`. A name with no dot, or only a leading dot such as `.gitignore`, gives `none`. This is what F03 expects (F03 plan). |
| `package` | The folder of the nearest ancestor folder that holds a tracked, non-skipped `package.json`, with `.` for the repository root. A file with no such ancestor has the package `.`. This is the folder, never the `name` field. |
| `role`, `roleEvidence` | See "Roles". |
| `contentHash` | The Git object ID of the entry (the blob, or the commit of a submodule), as hex. It is a hash of the content and costs no read, so a skipped file has one too. |
| `skipReason` | Present only on a skipped file, one of the reasons below. |

`files` is sorted by `path` in plain code-unit order of the whole path string, not by locale and **not in Git's tree order**. Git orders `a/b` before `a.b` (it compares names inside each folder); F02 orders `a.b` before `a/b`, because `.` sorts before `/`. `parsable`, `packages` and `configFiles` use the same rule (by `folder` for packages).

`layer` is **not** a field of `SourceFile` (`SourceFileSchema` is strict). It exists on each `ParsableFile` and each entry of `packages`, derived from the role by the table in "Roles".

Every tracked file whose path is valid UTF-8 appears in `files`: the six supported types, other types (`json`, `md`, images), and skipped files. Only files of the six types (`js`, `jsx`, `ts`, `tsx`, `html`, `css`) that are not skipped appear in `parsable`. In this spec the **config names** are `package.json` and any file name that starts with `tsconfig` or `jsconfig` and ends with `.json` (`tsconfig.json`, `tsconfig.app.json`, `jsconfig.json`), matched on the file name in lower case as written; every section uses this one definition.

### Skipped files

A skipped file stays in `files` with `skipReason`, is not read for its text, and is not in `parsable` or `configFiles`. Its role is `unclassified` with no evidence, **even if its name is a config name**: skipping is decided first, and a skipped `package.json` is not a package. The checks run in this order, and the first that applies gives the reason.

| Reason | Applies when |
| --- | --- |
| `symlink` | Git mode `120000` |
| `submodule` | Git mode `160000` |
| `node-modules` | Any path segment is `node_modules`, at any depth |
| `build-output` | The path has a segment `dist`, `build`, `out`, `coverage` or `.next` **and** that folder is at the repository root **or** its parent folder holds a tracked `package.json` in this commit. A folder with such a name anywhere else, such as `src/build/`, does not count. |
| `minified` | The name ends in `.min.js` or `.min.css`, in lower case |
| `oversized` | More than 1,048,576 bytes (1 MB, SRS §5.1), for a file of the six types or with a config name. Exactly 1,048,576 bytes is read. Files of other types are never read, so their size does not matter and gives no reason or limitation. The one exception is a test configuration (see "Test files"): above the limit it is not read, and F09 reports it. The size comes from Git's object header, without reading the content. |
| `file-limit` | See below |

**The file limit.** The limit is 10,000 (SRS §5.1). It counts only files of the six supported types that no other rule has skipped. They are taken in sorted path order. The first 10,000 are read, and every later one is skipped with `file-limit`. Files of other types are never counted. Both limits are options of `readSnapshot` (`maxFiles`, `maxFileBytes`) with these defaults, so a test can lower them.

Limitations for skips (NFR-03, NFR-06): `FILE_TOO_LARGE` for each oversized file, with its `path`; one `FILE_LIMIT_REACHED` when the file limit skipped any file, whose message gives the limit, the number skipped and the first skipped path. An oversized `package.json` or `tsconfig` is skipped like any other, so it is not a package and not carried, and its `FILE_TOO_LARGE` says so. Symlinks, submodules, `node_modules`, build output and minified files are recorded by `skipReason` only and give no limitation.

### Paths that are not UTF-8

Git stores a path as bytes, and the index holds text. A tracked entry whose path is not valid UTF-8 is left out before anything else is decided. It is not in `files`, `parsable`, `packages` or `configFiles`, it has no role and no skip reason, it does not count towards the file limit, and no `extends` or `references` reaches it. The bytes are checked, so a name that really holds U+FFFD is kept. When any entry is left out, there is one limitation `PATH_NOT_UTF8` with no `path`: "Files left out because their path is not valid UTF-8: N."

### Other limitations of the snapshot

| Code | When |
| --- | --- |
| `UNSUPPORTED_FILE_TYPE` | One per file type among `mjs`, `cjs`, `mts`, `cts`, `vue`, `svelte`, `scss`, `sass` and `less` that occurs in a non-skipped file. The message gives the type and the count. No `path`. These files stay in `files` with no `skipReason` and are not parsed. |
| `NO_SUPPORTED_FILES` | The tree holds no non-skipped file of the six types. This is not an error (F05 spec). |
| `INVALID_UTF8` | A parsable file, a carried configuration file or a test configuration is not valid UTF-8. It is decoded with replacement characters and still used. Has `path`. |
| `CONFIG_NOT_READ` | A file with a config name that is not valid JSON once a leading byte order mark, comments and trailing commas are removed (it is a valid `package.json` with a BOM that must not trigger this). Also an `extends` or `references` target that exists and cannot be read (oversized, invalid) and a chain deeper than 10. Has `path`. A bad `package.json` still makes its folder a package, with layer `unclassified` and no dependencies. A bad `tsconfig` or `jsconfig` is carried but nothing is followed from it. |
| `DUPLICATE_PACKAGE_NAME` | Two packages have the same `name`. Has `path` of the second one in `folder` order. The name is then ignored when looking for shared packages. A missing or non-string `name` is ignored without a limitation. |

The text of a file is decoded as UTF-8 and handed on **as it is**: the byte order mark and line endings are kept, because F01 counts positions on that text and F03 normalizes it.

### Roles (FR-06)

A role says what kind of code a file is, with the evidence for it. A **directory name is never evidence**. It is recorded as a hint only (`hint:folder:test`) and decides nothing (SRS FR-06, M02).

**Roles and their layers.** `layer` is the value used by the index (`LayerSchema`). The step from role to layer is this table and nothing else:

| Role | Layer |
| --- | --- |
| `react-client`, `browser-markup`, `browser-style` | `client` |
| `express-server`, `mongoose-model` | `server` |
| `test` | `test` |
| `shared-module` | `shared` |
| `config`, `unclassified` | `unclassified` |

**Which files get a role.** Rule 1 applies to any non-skipped file with a config name. Rules 2 to 9 apply only to non-skipped files of the six types. Every other file (`json`, `md`, images, `.mjs`, `Dockerfile`) is `unclassified`, whatever package it is in, and carries only hint evidence.

**Evidence.** Each item in `roleEvidence` is one string, with no repeats, in this order: `import:` items (in the order of first appearance in the file), `calls:`, `constructs:`, `filename:`, `test-file:`, `dependency:` (sorted), `consumers:`, then `hint:` items (in the order of the folders on the path). Only the evidence that decided the role is listed, plus the evidence of both sides for a conflict. An `unclassified` file whose package lists client or server modules (rules 7 to 10) records a `dependency:` item for each one seen, as the precedence below says; a package that lists neither gives no `dependency:` item. `hint:` items are added to **every** non-skipped file whose path passes through such a folder, and decide nothing.

| Form | Meaning |
| --- | --- |
| `import:<module>` | The file imports that module (for example `import:react`) |
| `calls:model`, `constructs:Schema` | The Mongoose signals below |
| `filename:<pattern>` | `*.test.*` or `*.spec.*`, or `package.json`, `tsconfig*.json`, `jsconfig*.json` |
| `test-file:<framework>` | F09 finds the file to be a test of `jest` or `vitest`, and it has no import or name of rule 2 |
| `dependency:<module>@<package folder>` | The package's manifest lists that module |
| `consumers:client,server` | The shared-module evidence below |
| `hint:folder:<name>` | A folder named `client`, `server`, `shared`, `common`, `test`, `tests` or `__tests__` is on the path. Never decisive. |

**What is read from a file.** Only `js`, `jsx`, `ts` and `tsx` files are scanned, with the grammars loaded by F03's loader (`parse/grammars.ts`, `loadParsers()`; F02 does not load grammars itself). The scan collects the string module names of `import … from`, `export … from`, `import 'x'`, `import('x')` and `require('x')`, type-only imports included, and two Mongoose signals. A module name is the specifier up to its first `/`, or up to its second for a scoped package (`react-dom/client` gives `react-dom`). Relative paths are not module names. A file with syntax errors yields what the parser found; F03 reports the error. F02 builds no entities.

**Module sets** (data, extendable without a behaviour change):

| Set | Modules |
| --- | --- |
| Client | `react`, `react-dom`, `react-router`, `react-router-dom`, `react-redux`, `@reduxjs/toolkit` |
| Server | `express`, `mongoose`, `mongodb` |
| Test | `vitest`, `jest`, `@jest/globals`, `mocha`, `node:test`, `cypress`, `@playwright/test`, and anything under `@testing-library/` |

Manifest dependencies are read from `dependencies`, `devDependencies`, `peerDependencies` and `optionalDependencies`. Test modules in a manifest never decide a package layer. They decide a role only through the test files that F09 finds (rule 2).

**The Mongoose signals.** A file that imports `mongoose` and calls a function named `model` (or `.model`) or constructs `Schema` (or `.Schema`) has `mongoose-model` evidence. The names matter only in a file that imports `mongoose`.

**Precedence.** For each file, the first rule that applies decides. Later rules are not tried.

| # | Rule | Role |
| --- | --- | --- |
| 1 | The file name is `package.json`, `tsconfig*.json` or `jsconfig*.json` | `config` |
| 2 | A file of the six types imports a test module, or its name matches `*.test.*` or `*.spec.*`, or F09 finds it to be a Jest or Vitest test file. **Test wins over everything below**, including client and server imports in the same file. | `test` |
| 3 | A script file has client evidence **and** server evidence in its own imports | `unclassified`, with both pieces of evidence listed. Nothing is guessed. |
| 4 | A script file has the Mongoose signals | `mongoose-model` |
| 5 | A script file imports a server module | `express-server` |
| 6 | A script file imports a client module | `react-client` |
| 7 | The file has no framework import (or is `html` or `css`), and its package's layer from dependencies is `client` | `react-client`, `browser-markup` for `html`, `browser-style` for `css` |
| 8 | The same, and the package layer is `server` | `express-server`. An `html` or `css` file in a server package is `unclassified`. |
| 9 | The package has no client or server dependency, and **positive evidence of sharing**: the package's own `name` is listed in a dependency field of at least one package whose layer is `client` and at least one whose layer is `server` (any version string counts, including `workspace:*`) | `shared-module` for a file of any of the six types, including `html` and `css`; evidence `consumers:client,server` |
| 10 | Anything else | `unclassified` |

So a file with no framework import takes its role from its package's dependencies alone (rules 7 and 8). If the package depends on **both** sides, or on neither and is not shared, the file is `unclassified` (rule 10), with `dependency:` items for what was seen. `shared-module` is never inferred from a name, a folder or the absence of evidence.

A file that imports a framework module of one side in a package that depends on the other side follows its own import (rules 5 and 6 come before 7 and 8).

**Package layer** (this is the `layer` in `packages`): `client` if the manifest lists a client module and no server module; `server` if it lists a server module and no client module; `shared` by the same shared evidence as rule 9; otherwise `unclassified`. A package whose layer is `shared` or `unclassified` gets no help from rules 7 and 8. `test` is never a package layer. There is no cycle: `client` and `server` come from manifests alone, and `shared` is decided after them.

**Layer of a file** is the table above applied to its role. It is the `layer` of the file's `ParsableFile`; `SourceFile` has no layer field.

### The result

```ts
/** A file whose text the resolvers read. The text never reaches the index. */
interface ConfigFile { path: string; text: string }

interface SnapshotResult {
  commitSha: string;
  files: SourceFile[];                      // every tracked file, sorted by path
  parsable: ParsableFile[];                 // path, package, layer, fileType (no dot), text
  packages: { folder: string; layer: Layer }[];   // "folder", as F03's PackageFolder
  configFiles: ConfigFile[];                // new
  testFiles: TestFile[];                    // added by F09
  limitations: Limitation[];
}

interface Stages {
  snapshot: (request: IndexRequest) => SnapshotResult | Promise<SnapshotResult>;
  ...
}
```

`packages` lists a folder for each tracked, non-skipped `package.json`. The root `.` is listed only if the root has one. A file whose package is `.` without a root manifest is in no `packages` entry (open question 3). Sorted by `folder`.

`Stages.snapshot` may return a promise, because reading from Git and loading the grammars are asynchronous. `runIndexing` awaits it, which a synchronous fake also satisfies. The change to the F05 spec is listed below.

### Test files (for F09)

Added by F09, whose spec decides what a test file is ("Finding test files" and "Reading a configuration"). The snapshot reads the module names of every script first, then finds the test files, then gives the roles, because rule 2 needs them.

For this it also reads `jest.config.*`, `vitest.config.*` and `vite.config.*`, of any extension that F09 names, as text. They are not in `configFiles`, and their text reaches no index or report. `testFiles` holds the path, framework and package of each test file, sorted by path. `limitations` also holds `TEST_CONFIG_NOT_READ` and `UNSUPPORTED_TEST_FRAMEWORK`.

### Configuration files (for F04)

`configFiles` holds, with their text:

1. Every tracked, non-skipped file with a config name, at any depth.
2. Every file those reach by `extends` (a string or a list) or by `references[].path`, followed transitively. An `extends` target is a relative path that starts with `./`, `../`, `.\` or `..\`; a backslash in it is read as a slash, as TypeScript does. A `references[].path` is always relative to the folder of the file that holds it, with or without that start, so `packages/shared` and `..` are followed. A target is tried as written, then with `.json` added (for `extends`); a `references` path that does not end in `.json` is a folder and means `tsconfig.json` in it. An absolute path, and a path that leaves the repository, is not read. A bare name in `extends`, such as `tsconfig.base.json` or `@tsconfig/node20/tsconfig.json` is a package, as in TypeScript, and is not read. A target that is not tracked or is skipped is not read, silently, because it is outside what F02 may hand over. A target that is tracked but oversized or invalid gives `CONFIG_NOT_READ`. Cycles stop. A chain is followed to a depth of 10 from the first file; a deeper target gives `CONFIG_NOT_READ`.

Finding these is done by reading the JSON text with comments and trailing commas removed, with no compiler (the TypeScript API stays in `resolve/`). The hand-over includes files that are not parsable as JSON, so F04 sees what was there. Resolving them is F04's.

This text is carried in `SnapshotResult` only. It is not a `SourceFile` field and never reaches the `RepositoryIndex` or any report (NFR-02). The files themselves are also in `files`, with their hash.

### Differences (FR-07)

`readDiff(path, effectiveBaseSha, headSha)` returns the changed files between two commits, sorted by `path`:

```ts
interface ChangedFile {
  path: string;                 // the path in head, or in base for a deletion
  oldPath?: string;             // only for a rename
  status: 'added' | 'modified' | 'deleted' | 'renamed';
  fileType: string;             // as above, no dot
  binary: boolean;
  linesAdded: number;           // 0 for binary
  linesDeleted: number;
  hunks: { oldStart: number; oldCount: number; newStart: number; newCount: number }[];
}
interface DiffResult { files: ChangedFile[]; limitations: Limitation[] }
```

- A rename is detected at 50% similarity (SRS FR-07). A renamed file with edits is `renamed` and has hunks for the edits; a 100% rename has none. Copies are not detected. Below 50% the result is `deleted` plus `added`.
- Hunks are the unified-diff ranges with no context lines, with Git's numbering: lines count from 1, and a count of 0 means the start is the line before. Line counts and hunks count lines as Git does, with a line ending in LF or CRLF as one line.
- Paths are read with `-z`, so quoting never changes them. No whitespace option is set (`--ignore-space-*` is never used). `fileType` is taken from the head path, or from the base path for a deletion; a rename that changes the extension has the new one.
- A change of file mode only is `modified` with no hunks. A change of type (file to symlink or back) is `modified`. A symlink or a submodule (modes `120000`, `160000`) has `binary: false`, `linesAdded` 0, `linesDeleted` 0 and no hunks, whatever Git prints for its target.
- `linesAdded` and `linesDeleted` feed the features of the same name (SRS §4, F12).
- Every changed path that is valid UTF-8 is listed, including skipped and non-source files; the consumer joins it to the snapshot of the matching revision. The comparison is of `effectiveBaseSha` against `headSha`, so changes that exist only on the requested base are not reported (SRS §3.5).
- Git's own rename limit applies (see Known limitations); F02 sets no other.
- `readDiff` returns file and line differences only. The contents of both revisions come from `readSnapshot` on `effectiveBaseSha` and on `headSha`, which the caller (F05's comparison and F06) runs; together they are FR-07's "base snapshot, head snapshot and source contents". The local repository path is the "local processing location" of FR-05.
- **Manifests and compiler settings.** A changed (added, modified, deleted or renamed) file with a config name, whose path has no `node_modules` segment, gives a limitation `CONFIG_CHANGED` with its `path`, because their effect on code is not analyzed (SRS FR-07, Modification M6). A rename reports the new path. Moving a `package.json` into `node_modules` reports `CONFIG_CHANGED`, with the path under `node_modules`. A file only reached by `extends`, such as `base.json`, is not named here and gives none (Known limitations).
- A changed file whose path is not valid UTF-8 is not in `DiffResult.files`. A rename between such a path and a valid one is reported for the valid path alone, with no `oldPath`: `added` with all its lines when the new path is valid, `deleted` with all its lines when the old one is. When any change is left out or rewritten this way, there is one limitation `PATH_NOT_UTF8` with no `path`: "Changes left out or rewritten because a path is not valid UTF-8: N." A path that is left out gives no `CONFIG_CHANGED`.

## `mern-orders` (worked by hand)

Base and head have the same 16 files, with the same roles. They are in code-unit path order, so `Checkout.tsx` comes before `api.ts`. `contentHash` is the Git object ID of each entry (`git rev-parse <commit>:<path>`). The evidence column follows the order set in "Evidence". Every row also gets the hints of its folders: `client` and `server` are listed, and `src`, `controllers`, `models` and `routes` are not hint names.

| Path | Type | Package | Role | Layer (if parsable) | Rule | `roleEvidence` |
| --- | --- | --- | --- | --- | --- | --- |
| `client/index.html` | `html` | `client` | `browser-markup` | `client` | 7 | `dependency:react-dom@client`, `dependency:react@client`, `hint:folder:client` |
| `client/package.json` | `json` | `client` | `config` | none | 1 | `filename:package.json`, `hint:folder:client` |
| `client/src/Checkout.tsx` | `tsx` | `client` | `react-client` | `client` | 7 | `dependency:react-dom@client`, `dependency:react@client`, `hint:folder:client` |
| `client/src/api.ts` | `ts` | `client` | `react-client` | `client` | 7 | as `Checkout.tsx` |
| `client/src/format.js` | `js` | `client` | `react-client` | `client` | 7 | as `Checkout.tsx` |
| `client/src/main.jsx` | `jsx` | `client` | `react-client` | `client` | 6 (imports `react-dom/client`) | `import:react-dom`, `hint:folder:client` |
| `client/src/styles.css` | `css` | `client` | `browser-style` | `client` | 7 | as `Checkout.tsx` |
| `client/test/Checkout.test.tsx` | `tsx` | `client` | `test` | `test` | 2 | `import:@testing-library/react`, `import:vitest`, `filename:*.test.*`, `hint:folder:client`, `hint:folder:test` |
| `server/package.json` | `json` | `server` | `config` | none | 1 | `filename:package.json`, `hint:folder:server` |
| `server/src/app.ts` | `ts` | `server` | `express-server` | `server` | 5 | `import:express`, `hint:folder:server` |
| `server/src/controllers/orders.ts` | `ts` | `server` | `express-server` | `server` | 5 (the type import counts) | `import:express`, `hint:folder:server` |
| `server/src/models/order.ts` | `ts` | `server` | `mongoose-model` | `server` | 4 | `import:mongoose`, `calls:model`, `constructs:Schema`, `hint:folder:server` |
| `server/src/routes/orders.ts` | `ts` | `server` | `express-server` | `server` | 5 | `import:express`, `hint:folder:server` |
| `server/test/orders.test.ts` | `ts` | `server` | `test` | `test` | 2 | `import:vitest`, `filename:*.test.*`, `hint:folder:server`, `hint:folder:test` |
| `warehouse/package.json` | `json` | `warehouse` | `config` | none | 1 | `filename:package.json` |
| `warehouse/src/queue.ts` | `ts` | `warehouse` | `unclassified` | `unclassified` | 10 (no dependency, no consumer) | none |

Packages: `client` (layer `client`), `server` (`server`) and `warehouse` (`unclassified`); there is no root package. `parsable` holds the 13 files of the six types, 7 from `client`, 5 from `server` and 1 from `warehouse`. The 3 `package.json` files are in `configFiles` and in `files` only. No skip and no limitation arises. The base-to-head diff holds exactly one entry: `server/src/models/order.ts`, `modified`, `linesAdded` 1, `linesDeleted` 0, one hunk `{ oldStart: 10, oldCount: 0, newStart: 11, newCount: 1 }`, and no limitation.

## Changes to other specs

These go into revisions of those specs, not into F02.

| Spec | Change |
| --- | --- |
| F05 | `Stages.snapshot` and `runIndexing` become async-aware. `SnapshotResult.packages` uses `folder`, not `path` (F04 change 2). `SnapshotResult.configFiles` is added (F04 change 5). `Stages.snapshot` may return a promise (with F04 change 1 for `parse`). AC14 is extended to say that no configuration text reaches the index. The "Role to layer" open question (7) is answered by the table above. |
| F04 | The input table says `configFiles` is now carried, and that a target that is untracked, skipped, oversized or past depth 10 is absent. F02 reports `CONFIG_NOT_READ` for a configuration file that is not valid JSON (line 76 of F04 says F04 does); F04 reports it only for an `extends` it cannot resolve, so one file does not get two. |
| F03 | None. F02 gives files without a manifest above them the package `.`, which `packages` does not list; `parseSources` accepts that (open question 3). |
| ROADMAP | Remote cloning, credentials and fork pull request fetch have no owner (open question 1). |

## Edge cases

| Case | Expected result |
| --- | --- |
| A branch and a tag with one name | Git's own precedence decides; the result is a full SHA |
| An annotated tag | The SHA of the commit it points to |
| A ref that names a tree or blob | `INVALID_REVISION` |
| A ref such as `--output=x` or `main; touch x` | `INVALID_REVISION`; nothing runs |
| The base is an ancestor of the head | Both base SHAs equal; the diff is the head's changes |
| Base equals head | Equal SHAs; an empty `DiffResult.files`; no limitation |
| The branches diverged (base has newer commits) | The effective base is the merge base; only the head's changes are reported |
| Two unrelated histories | `NO_MERGE_BASE` |
| An empty tree, or only `.md` files | `NO_SUPPORTED_FILES`; empty `parsable`; not an error |
| A `.JS` file | `fileType` `js`, parsed |
| A file with no extension, `Dockerfile` | `fileType` `none`, not parsed, no limitation |
| `.d.ts` file | `ts`, parsed |
| `src/build/x.js` where `src` has no manifest | Not skipped |
| `build/x.js` at the root, or beside a `package.json` | Skipped, `build-output` |
| `node_modules/a/node_modules/b/index.js` | Skipped, `node-modules` |
| A `package.json` inside `node_modules` | Skipped; not a package; not in `configFiles` |
| A nested `package.json` | Its folder is its own package; its files belong to it |
| A package folder with the same `name` twice | `DUPLICATE_PACKAGE_NAME`; the name gives no shared evidence |
| A file in a package that depends on both `react` and `express`, with no framework import | `unclassified` |
| A file in a client package that imports `express` | `express-server` (its own import first) |
| A file in a folder named `client` with no import and no manifest | `unclassified`, evidence `hint:folder:client` only |
| A `package.json` that is skipped (in `node_modules`, or oversized) | `unclassified`, no evidence; not a package |
| A 5 MB `.png` | In `files`, no `skipReason`, never read |
| `data.test.json` | `unclassified`: the name rule is for the six types only |
| A `tsconfig` with comments and trailing commas | Parsed; its `extends` followed |
| `extends` of a package name, a bare `base.json`, an absolute path, or a path above the root | Not followed; no entry, no limitation |
| A `references` cycle | Both files carried once; stops |
| A file in a renamed folder | `renamed` with the old path |
| A path with spaces, quotes or non-ASCII characters | Exact in `files`, `ChangedFile` and `configFiles` |
| Two files whose names differ only in bytes that are not UTF-8 | Neither is in `files`; `PATH_NOT_UTF8` with a count of 2 |
| A binary file changed | `binary: true`, `linesAdded` 0, no hunks |
| A repository with `core.autocrlf` or `.gitattributes` filters | Text is the stored blob, unconverted |

## Acceptance criteria

Each one can be checked by a test. Never renumber them.

- **AC1** (FR-05) Given a branch, a tag, an annotated tag, a full SHA, an abbreviated SHA and `HEAD`, then each resolves to the full commit SHA. Given a ref that names no commit, a blob, an empty string, `--output=x` and `x; touch marker`, then each gives `INVALID_REVISION` and no marker file exists. Given a folder that is not a repository, then `NOT_A_REPOSITORY`.
- **AC2** (FR-05, FR-07) Given a requested base that is an ancestor of the head, then `effectiveBaseSha` equals `requestedBaseSha`. Given a base and a head that diverged, then `effectiveBaseSha` is their merge base and differs from `requestedBaseSha`. Given two unrelated histories, then `NO_MERGE_BASE`.
- **AC3** (FR-07, SRS §3.5) Given a base branch with new commits that are not in the head branch, then the diff between the effective base and the head holds only the changes made on the head, and nothing that was changed only on the base branch.
- **AC4** (FR-06, FR-07) Given `mern-orders` base and head, then `files` (including `role`, `roleEvidence` and `contentHash`, the last checked against `git rev-parse <commit>:<path>`), `parsable` (13 files, with the layers listed), `packages`, `configFiles` (the three `package.json` files) and `limitations` (none) equal the table in "`mern-orders`", in the order given.
- **AC5** (FR-06) Given one file for each row below, in a repository built for the test, then each has exactly the role, layer and `roleEvidence` shown:

  | Input | Role | Layer | `roleEvidence` |
  | --- | --- | --- | --- |
  | `package.json`, and `tsconfig.app.json` | `config` | none | `filename:<name>` |
  | Imports `react` then `vitest` | `test` | `test` | `import:vitest` |
  | `a.spec.ts` that imports `express` | `test` | `test` | `filename:*.spec.*` |
  | Imports `react` and `express` | `unclassified` | `unclassified` | `import:react`, `import:express` |
  | Imports `mongoose`, calls `model(` | `mongoose-model` | `server` | `import:mongoose`, `calls:model` |
  | Imports `express` | `express-server` | `server` | `import:express` |
  | Imports `react-router-dom/x` | `react-client` | `client` | `import:react-router-dom` |
  | `.ts` with no import, in a package listing `react` | `react-client` | `client` | `dependency:react@<folder>` |
  | The same, in a package listing `express` | `express-server` | `server` | `dependency:express@<folder>` |
  | The same, in a package listing `react` and `express` | `unclassified` | `unclassified` | `dependency:express@<folder>`, `dependency:react@<folder>` |
  | The same, in a package listing neither | `unclassified` | `unclassified` | none |
  | Imports `express`, in a package listing `react` | `express-server` | `server` | `import:express` |
  | `.html` and `.css` in a package listing `react`; the same in a package listing `express` | `browser-markup`, `browser-style`; both `unclassified` | `client`; `unclassified` | `dependency:react@<folder>`; `dependency:express@<folder>` |
  | A `.json`, `.md` and `.mjs` file in a package listing `react` | `unclassified` | none | none |

  (`hint:` items are added to each as "Evidence" says; the test files are placed outside folders with hint names.)
- **AC6** (FR-06) Given a package that no package depends on, one that only a client package depends on, and one that a client and a server package both depend on (once with `"workspace:*"` and once with a version range), then only the last gives `shared-module` for its files that have no framework import, `.html` and `.css` included, with `consumers:client,server` and layer `shared`, and the first two give `unclassified`. Given two packages with one `name`, and one without a `name`, then `DUPLICATE_PACKAGE_NAME` for the first pair only, and no `shared-module` from it.
- **AC7** (FR-06, must not) Given files in folders named `client`, `server`, `shared` and `test` in a repository with no manifest and no framework import, then each is `unclassified`, with layer `unclassified`; its evidence holds only the `hint:folder:` items; and no file gets a role from a folder name. Given the same files in a package whose manifest lists `react` and `express`, the result is the same, except that the evidence also holds `dependency:express@<folder>` and `dependency:react@<folder>`, before the hints.
- **AC8** (FR-06, NFR-03) Given `node_modules` at the root and at a depth; `dist`, `build`, `out`, `coverage` and `.next` at the root, beside a `package.json`, and deeper with no `package.json` beside them (kept); `.min.js` and `.min.css`; a symlink; a submodule; a file of 1,048,576 bytes and one of 1,048,577 bytes; a 5 MB `.png`; a `node_modules/x/a.min.js`; a symlink inside `dist`; and a `package.json` inside `node_modules`, then each is skipped or kept as listed, with the first reason of the order given (`node-modules`, `symlink`). Each skipped file is in `files` with its `skipReason`, not in `parsable`, and `unclassified`. The oversized one has `FILE_TOO_LARGE` with its path, the 1,048,576-byte file is read, and the `.png` has no reason or limitation.
- **AC9** (FR-06, NFR-03) Given `maxFiles` of 3 and a tree with five files of the six types, among them `a.b/x.ts` and `a/x.ts`; a skipped `node_modules` file of a supported type; and many `.json` and `.md` files, then the first three in code-unit path order (`a.b/x.ts` before `a/x.ts`, which is not Git's order) are in `parsable`, the other two have `file-limit`, `FILE_LIMIT_REACHED` is reported once with the first skipped path, and the skipped and other files did not count. The result is the same when the tree is built in another order. Given `maxFileBytes` of 10, then a file of 11 bytes is `oversized`.
- **AC10** (FR-06, NFR-06) Given a tree with only `.md` files, then `NO_SUPPORTED_FILES` and no error. Given `.mjs`, `.vue` and `.scss` files, then one `UNSUPPORTED_FILE_TYPE` for each type with its count, and the files are in `files` with no `skipReason`. Given a `package.json` that is not valid JSON, then `CONFIG_NOT_READ` with its path, its folder is still a package with layer `unclassified`, and the rest of the snapshot is returned. Given a valid `package.json` that starts with a byte order mark, then no limitation. Given an invalid UTF-8 `.js` file and an invalid UTF-8 `tsconfig.json`, then `INVALID_UTF8` for each, and the first is in `parsable`. Given a nested `package.json`, then its folder is a separate package and its files belong to it; given a file with no `package.json` above it, then its package is `.` and `packages` has no `.` entry.
- **AC11** (FR-06, NFR-04) Given a file with a byte order mark and CRLF line endings, and a repository with `core.autocrlf` and a `.gitattributes` filter, then the `text` of its `ParsableFile` is the stored bytes decoded, unconverted.
- **AC12** (FR-06) Given `package.json`, `tsconfig.json`, `tsconfig.app.json` and `jsconfig.json`, and a `tsconfig` that `extends` `./base` and `./base.json`, `extends` a list, and `references` a file path and a folder path, in a chain and in a cycle, then `configFiles` holds each file once with its text, sorted, and those targets that have no config name are included. Given an `extends` of a package name, of `tsconfig.base.json` without `./`, of a path above the root, of an untracked file, and of a file in `node_modules`, then none of them is carried and none gives a limitation. Given an `extends` of an oversized tracked file, and a chain of 12 files, then the oversized file and the files past depth 10 are not carried, with `CONFIG_NOT_READ`. Given a `tsconfig` with comments and trailing commas, then its `extends` is followed. Given a `tsconfig` that is not valid JSON, then it is carried, nothing is followed from it, and `CONFIG_NOT_READ` has its path. Given a `references` path that does not start with `./` or `../`, such as `packages/shared`, `build.json` or `..`, then it is followed from the folder of its config file. Given an absolute `references` path, or one that leaves the repository, then it is not followed and gives no limitation.
- **AC13** (NFR-02) Given a snapshot of files that each hold a distinct marker string of at least 20 characters, then every `SourceFile` passes `SourceFileSchema` and holds no marker, and no marker of a file in `configFiles` or `parsable` appears in the JSON of the `RepositoryIndex` that `assembleIndex` builds from it. (The check with real stages is F05's AC14.)
- **AC14** (FR-07) Given an added, a modified, a deleted, a renamed (100%) and a renamed-with-edits file, a rename that changes the extension, a rename below 50% similarity (then `deleted` and `added`), a binary file, a mode-only change, a symlink and a submodule change, and paths with spaces, quotes and non-ASCII characters, then each `ChangedFile` has the status, `oldPath`, `fileType`, line counts and hunks that were worked out by hand. Given the `mern-orders` base and head, then the diff is exactly the one entry in "`mern-orders`". Given base equal to head, then `DiffResult.files` is empty.
- **AC15** (FR-07) Given a change to `package.json`, to `tsconfig.app.json`, to `jsconfig.json` and a rename of a `package.json`, then each gives `CONFIG_CHANGED` with its path (the new path for the rename). A change to `src/a.ts`, to `node_modules/x/package.json` and to a file reached only by `extends` gives none.
- **AC16** (NFR-04) Given the same repository in two folders, and with the same files committed in another order, then the `SnapshotResult` and the `DiffResult` are equal as JSON, text included.
- **AC17** (NFR-01) Given a repository whose `.git/config` sets `diff.external`, a `textconv` driver, a `filter` (`clean` and `smudge`), `core.fsmonitor` and `core.hooksPath` to commands that write a marker, whose `.gitattributes` names them, and whose tracked `package.json` has a `postinstall` script and whose `tsconfig` and `vite.config.js` would write a marker when run, then after `resolveRevisions`, `readSnapshot` and `readDiff` no marker exists. The commands Git runs for these functions are given an argument list, with `-c core.fsmonitor=false` and `-c core.hooksPath` set to an empty folder, and `GIT_*` variables of the caller's environment never reach Git (a `GIT_DIR` that points elsewhere changes nothing). The test sets the Git configuration by writing the repository's own `.git/config`, not through `GIT_CONFIG_*`.
- **AC18** (FR-06, F03 and F05 contract) Given `mern-orders`, then the `parsable` files and `packages` are accepted as `ParseInput` by `parseSources` with no type conversion, every `fileType` is one of `js`, `jsx`, `ts`, `tsx`, `html` and `css`, and the result has a `file` or `document` entity for each of the 13 files. Once F05's revision has landed: a test double of `Stages.snapshot` that returns a promise, and one that returns a plain value, both run through `runIndexing`.
- **AC19** (FR-05) Given a shallow clone in which the two commits have no common ancestor within the history, then `NO_MERGE_BASE`, and its message says the repository is shallow.
- **AC20** (FR-06, FR-07, NFR-06) Given a tree with the files `a\xfe.js` and `a\xff.js` (bytes), a file under a folder with such a name, and `ok.js`, then `files` holds only `ok.js`, and `PATH_NOT_UTF8` counts 3. A name that holds U+FFFD is kept. Given a change to such a file, a rename from such a name to a valid one and the reverse, then the diff holds only the `added` and `deleted` entries for the valid paths, with their line counts and hunks, and `PATH_NOT_UTF8`.

## Known limitations

- Roles come from module names, a short list of names, and manifests. A project that uses other frameworks (`fastify`, `koa`, `next`, `vue`) has those files as `unclassified` unless a package depends on a listed module.
- Files without a manifest above them belong to package `.`, so two independent folders without manifests share one package.
- F02 scans each script file for specifiers and F03 parses it again. The work is done twice. A shared parse is possible later and changes no result.
- Git's rename detection uses its own algorithm and its default rename limit (`diff.renameLimit`). A very large change may be reported as added and deleted files with no warning. Only the 50% similarity is set here.
- A change to a file that only an `extends` reaches (such as `base.json`) gives no `CONFIG_CHANGED`.
- `HistoryReader` (FR-08) does not exist until F12.
- `UNSUPPORTED` report status for a tree with only unclassified files (SRS §4) is decided from the index, not here; F02 reports only `NO_SUPPORTED_FILES`.

## Open questions

None is BLOCKING.

1. **Remote repositories and pull requests from forks. Not blocking for F02, a gap in the plan.** FR-05 asks for bare clones, credentials and fork pull request fetches. `ROADMAP.md` gives them to no feature: F17 lists "PostgreSQL, API, queue, worker, Neo4j" and F18 "Sign-in, repositories, access". Recommended: put them in F17 (clone and fetch, run by the worker) with F18 supplying the credentials, and add a line to the F17 row. The owner decides.
2. Not blocking: `contentHash` is the Git object ID, which is a hash of the stored bytes and costs no read. A tool that hashes the normalized text would differ. Recommended: keep. F06 compares entity hashes, not file hashes.
3. Not blocking, **decided by reading the code**: `parseSources` makes package entities only from `packages` and does not require every `file.package` to be listed, so a file in package `.` with no root manifest is accepted. Recommended: keep as written.
4. Not blocking: a file named `*.test.*` or `*.spec.*` is `test` on its name alone, with no test import. File names are not directory names, and it is the near-universal convention. Recommended: keep.
5. Not blocking: the list of module names for roles is short and fixed. Recommended: keep it as data in one file, and extend it when the accuracy check at G2 finds misses.
6. Not blocking: F02 reads `tsconfig` JSON with a small comment remover, not the TypeScript API, because compiler calls stay in `resolve/`. A file that this reader cannot parse but the compiler can leads to a missed `extends`, reported as `CONFIG_NOT_READ`. Recommended: keep.
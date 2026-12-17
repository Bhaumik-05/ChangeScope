# Git Objects — ChangeScope

## 1. Why do we need to understand Git objects?

ChangeScope needs to retrieve two versions of a repository, identify changed JavaScript/TypeScript files, and analyze their impact without executing the application.

Git objects explain how Git stores and retrieves those versions. We only need to understand three main object types: **Blob, Tree and Commit**.

## 2. Content-addressable storage

Git stores objects using identifiers derived from their content. Think of its object database as a key-value store:

```text
Object ID (hash)  →  Stored object
```

In a SHA-1 repository, the identifier is a 40-character hexadecimal hash calculated from the object's header and content. Git also supports SHA-256 repositories, so our engine should treat object IDs as opaque strings rather than assume a fixed length.

Identical file contents produce the same blob ID within the same object format. Changing the contents produces a different ID in normal operation.

**ChangeScope relevance:** Blob IDs can help identify unchanged file contents between snapshots and potentially avoid repeated parsing.

## 3. Blob — File contents

A blob (binary large object) stores the contents of a file, not its filename or path.

Suppose `math.ts` changes:

```typescript
// Version 1
export const tax = 0.18;
```

```typescript
// Version 2
export const tax = 0.20;
```

```mermaid
flowchart LR
    A[Version 1] --> B[Blob A]
    C[Version 2] --> D[Blob B]
```

Git can retain both versions as separate blobs. Two files with identical contents can reference the same blob.

```bash
git cat-file -p <blob-id>
```

This retrieves the stored contents.

**ChangeScope relevance:** The retrieved source text becomes input to our TypeScript parser. A blob alone cannot tell us which repository path the code belongs to.

## 4. Tree — Repository directory structure

A tree represents a directory in a Git snapshot. Its entries contain names, modes and object IDs pointing to blobs or other trees.

Consider this repository:

```text
project/
├── package.json
└── src/
    ├── app.ts
    └── math.ts
```

```mermaid
flowchart TD
    R[Root tree] -->|package.json| P[Blob: package contents]
    R -->|src| S[Subtree]
    S -->|app.ts| A[Blob: app contents]
    S -->|math.ts| M[Blob: math contents]
```

The filename belongs to the tree entry, while the file contents belong to the blob.

```bash
git ls-tree -r HEAD
```

This recursively lists the entries in the current commit's tree, including their paths and object IDs.

**ChangeScope relevance:** The repository reader can discover source files and configuration files at a particular commit. It should filter out irrelevant files and distinguish regular files from symbolic links and submodules.

## 5. Commit — A repository snapshot and its history

A commit records a reference to the root tree, parent commit IDs, author and committer information, timestamps and a commit message.

A commit is not simply a list of changed lines. Its root tree represents the complete tracked snapshot at that point in history.

```mermaid
flowchart TD
    C2[Commit B] -->|parent| C1[Commit A]
    C1 --> T1[Root tree A]
    C2 --> T2[Root tree B]
    T1 -->|app.ts| X[Unchanged blob]
    T2 -->|app.ts| X
    T1 -->|math.ts| Y[Old blob]
    T2 -->|math.ts| Z[New blob]
```

Unchanged contents can be shared across snapshots. A first commit has no parent; a merge commit can have multiple parents.

```bash
git log --oneline
git cat-file -p HEAD
```

**ChangeScope relevance:** Commit IDs identify the exact baseline and target versions to analyze. We should resolve branch names to commit IDs before starting analysis because branches can move.

## 6. Retrieving snapshots and detecting changes

Suppose `BASE` and `TARGET` represent two selected commit IDs. Replace these placeholders with real commit IDs when running the commands.

| Command | Purpose |
|---|---|
| `git rev-parse HEAD` | Resolve the current commit ID |
| `git ls-tree -r BASE` | Discover files in the baseline snapshot |
| `git ls-tree -r TARGET` | Discover files in the target snapshot |
| `git show BASE:src/math.ts` | Retrieve the old source code |
| `git show TARGET:src/math.ts` | Retrieve the new source code |
| `git diff --name-status BASE TARGET` | Identify added, modified and deleted files (and renames when detected) |
| `git diff BASE TARGET -- src/math.ts` | Retrieve line-level changes for a file |

These read operations do not require switching the working directory to each commit. Added files have no old version; deleted files have no new version. The ingestion engine must handle both cases.

## 7. How this fits into ChangeScope

```mermaid
flowchart TD
    A[Selected base and target commits] --> B[Read trees and source blobs]
    B --> C[Extract Git diff]
    B --> D[Parse JS and TS snapshots]
    D --> E[Extract symbols and dependencies]
    C --> F[Identify changed code entities]
    E --> F
    F --> G[Dependency graph traversal]
    G --> H[Potential impact report]
```

For example, if `math.ts` changes and `app.ts` calls a function defined in `math.ts`, Git identifies the changed file and lines. The TypeScript Compiler API and our dependency graph identify the potentially affected caller.

**Important distinction:** Git understands file versions and textual differences. It does not understand function dependencies or semantic impact. That is the responsibility of ChangeScope.

Blob equality is useful for caching syntax extraction, but it does not guarantee that semantic dependencies remain unchanged: imports, configuration or other files may have changed.

## 8. What we do not need to implement

Git already handles object hashing, compression, storage and retrieval. We do not need to manually create blobs, manipulate the staging index, decompress loose objects or implement Git's object database. Objects may also be packed, so reading `.git/objects` directly is unnecessary and unreliable as a general retrieval strategy.

For the initial engine, use Git commands through a Node.js Git integration. Pass arguments safely without constructing shell commands from untrusted input. Analyze repository contents without executing their code.

## Summary

| Concept | Remember it as |
|---|---|
| Blob | What a file contains |
| Tree | Where files are located in a snapshot |
| Commit | Which snapshot and history we are analyzing |
| Object ID | Identifier for a stored Git object |
| Git diff | What text changed between snapshots |

Source: supplied Git Objects reading (Pro Git, Git Internals). The ChangeScope examples, read-only ingestion commands and implementation recommendations are project-specific extensions. Low-level Ruby, compression and object-creation exercises are intentionally omitted.

Further reading: [Git Internals — Git Objects](https://git-scm.com/book/en/v2/Git-Internals-Git-Objects).

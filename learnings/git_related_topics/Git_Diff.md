# Git Diff — ChangeScope

## 1. What is Git Diff?

`git diff` compares two versions of content and reports what changed. For ChangeScope, it is the starting point of change detection: identify changed files and lines before using the TypeScript Compiler API to identify affected functions and dependencies.

Git diff is textual, not semantic. It does not know whether a changed line breaks a caller.

```mermaid
flowchart TD
    A[Base commit] --> C[Git diff]
    B[Target commit] --> C
    C --> D[Changed files and line ranges]
    D --> E[Map ranges to AST nodes]
    E --> F[Changed symbols]
    F --> G[Dependency graph traversal]
    G --> H[Potential impact report]
```

## 2. Comparing snapshots

A snapshot is the repository's state at a particular commit. The first endpoint is the old version (preimage); the second is the new version (postimage).

| Command | Meaning | ChangeScope use |
|---|---|---|
| `git diff A B` | Compare snapshots A and B | Arbitrary commit comparison |
| `git diff A..B` | Same as above | Alternative syntax |
| `git diff A...B` | Compare merge base of A and B with B | PR-style comparison |
| `git diff HEAD^ HEAD` | Compare first parent with latest commit | Single-commit analysis, when a parent exists |
| `git diff` | Unstaged tracked changes | Local debugging only |
| `git diff --cached` | Staged changes relative to HEAD | Local debugging only |

### Two-dot vs three-dot

```mermaid
flowchart LR
    O[Common ancestor O] --> A[Main tip A]
    O --> B[Feature tip B]
```

- `git diff A..B` compares A with B, including differences caused by changes on main.
- `git diff A...B` compares O with B, isolating the feature branch's net changes since the merge base.

For a pull request, use the merge-base comparison. For an explicit snapshot comparison, use two endpoints. Neither notation means that Git returns a list of all intervening commits.

```bash
git merge-base main feature
git diff main...feature
```

**Implementation recommendation:** Resolve branch names to commit IDs once and retain the actual comparison base and target IDs. Branches can move during analysis. Ensure the necessary history is available; shallow clones may lack the merge base.

## 3. Identify changed files

```bash
git diff --name-status -M A B
```

Illustrative output:

```text
M       src/auth.service.ts
A       src/token.ts
D       src/legacy.ts
R100    src/user.ts    src/user.service.ts
```

| Status | Meaning | Engine handling |
|---|---|---|
| M | Modified content or mode | Compare old and new versions |
| A | Added file | Parse new snapshot |
| D | Deleted file | Parse old snapshot |
| R | Detected rename | Preserve old and new paths |
| C | Detected copy | Preserve source and destination if copy detection is enabled |
| T | File type changed | Check whether it remains a supported regular source file |

`-M` enables rename detection. `R100` indicates 100% similarity; rename detection is heuristic, not proof of identity. Copy detection (`-C`) is optional for the initial engine.

For machine consumption use `git diff --name-status -z -M A B`. The `-z` option separates fields with NUL bytes rather than relying on whitespace or quoted filenames. Rename/copy records have two paths; ordinary records have one.

## 4. Understand the patch and hunks

A patch is a textual description of changes. A hunk is a contiguous section of that patch containing changed lines and optional surrounding context.

```diff
diff --git a/src/auth.ts b/src/auth.ts
--- a/src/auth.ts
+++ b/src/auth.ts
@@ -10,3 +10,3 @@
 export function validate(token: string) {
-    return token.length > 0;
+    return token.length > 20;
 }
```

| Part | Meaning |
|---|---|
| `a/` | Old snapshot path |
| `b/` | New snapshot path |
| `---` / `+++` | Old/new file headers, not changed code |
| `@@ -10,3 +10,3 @@` | Old start/count and new start/count |
| `-` | Removed line from old snapshot |
| `+` | Added line in new snapshot |
| Space | Unchanged context line |

Here both hunks start at line 10 and cover three lines. The actual changed line is line 11 in each version.

```bash
git diff --no-color --no-ext-diff --no-textconv --default-prefix -U0 -M A B
```

`-U0` removes surrounding context, making changed ranges easier to extract. The other flags help produce predictable output without external diff or text conversion helpers.

### Hunk parsing logic

Maintain separate old and new line counters initialized from the hunk header.

| Line prefix | Record | Advance |
|---|---|---|
| `-` | Old line changed | Old counter |
| `+` | New line changed | New counter |
| Space | Context only | Both counters |
| `\\` | No-newline marker | Neither |

A missing count means one line. A count of zero represents an empty range (insertion or deletion), not an actual changed line on that side. Parse headers separately from hunk bodies; support multiple hunks per file.

## 5. Map changed lines to code entities

Suppose the old and new versions of `validate()` differ as shown above. The engine retrieves both file contents, parses each version, and intersects changed line ranges with AST node source spans.

```mermaid
flowchart TD
    A[Old changed lines] --> B[Old AST]
    C[New changed lines] --> D[New AST]
    B --> E[Match affected declarations]
    D --> E
    E --> F[validate function changed]
    F --> G[Find callers in dependency graphs]
```

Use old ASTs for deletions and new ASTs for additions. Compare both for modifications. TypeScript source line indices are zero-based; Git patch line numbers are one-based, so normalize them before matching.

A deleted function may not exist in the new graph. Retain old dependency information to identify its former callers. Unchanged files may also be impacted, so do not restrict dependency graph construction to changed files.

## 6. Change statistics

```bash
git diff --numstat -z -M A B
```

Human-readable illustration (without `-z`):

```text
4    2    src/auth.ts
8    0    src/token.ts
```

The columns are added lines, deleted lines and path. Binary files report `-` for both counts. With `-z`, renamed/copied entries have an extra NUL before the old and new paths; handle these separately.

These counts can be useful report features, but more changed lines do not necessarily mean greater regression risk. A one-line change to authentication may affect many callers.

## 7. Proposed output of the diff extractor

```json
{
  "baseCommit": "A",
  "targetCommit": "B",
  "files": [
    {
      "status": "M",
      "oldPath": "src/auth.ts",
      "newPath": "src/auth.ts",
      "oldChangedLines": [11],
      "newChangedLines": [11]
    }
  ]
}
```

This is an illustrative internal data contract, not a finalized schema. Use null for an absent path on added/deleted files. The AST analysis stage consumes this output; the diff extractor does not determine semantic impact itself.

## 8. What to implement first

- Compare two explicit commit snapshots.
- Extract file statuses and old/new paths.
- Extract changed line ranges from unified patches.
- Retrieve corresponding source contents and pass them to AST analysis.
- Test additions, deletions, modifications, renames, multiple hunks, empty ranges and unusual filenames.

Use Git's existing diff algorithm rather than implementing Myers or another algorithm yourself. For the Node.js engine, invoke Git with an argument array (no shell), validated commit IDs and a controlled repository directory. Do not execute repository code. Handle missing commits, binary files and command failures explicitly.

Avoid ignoring whitespace globally: whitespace inside strings or template literals can be meaningful. Git's function-context hints are not a substitute for TypeScript AST analysis.

## Reference and scope

Source: supplied `git-diff` manual, particularly the comparison forms, patch format, name-status, numstat and rename options. See [Git diff documentation](https://git-scm.com/docs/git-diff).

The ChangeScope pipeline, example code, data contract and implementation precautions are project-specific recommendations added to explain the source. Advanced diff algorithms, display options, pickaxe searches, configuration details and combined merge-diff parsing are intentionally omitted from these initial notes. A merge commit can initially be analyzed by explicitly comparing it with a selected parent; that is not the same as a combined diff.

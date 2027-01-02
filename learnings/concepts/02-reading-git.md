# 2. Reading Git (F02)

**Summary:** F02 turns a branch name or commit into an exact list of files and their text. It reads straight from Git's storage, so your working folder is never touched.

## Real-life analogy

A library keeps every edition of a book. You ask for "edition 5" and read it **in the reading room**. You do not take it home and replace the copy on your desk. That is reading a commit **without checkout**.

## Idea 1: the merge base

To find what *you* changed, compare your branch with the point where it **split** from `main`, not with today's `main`.

```mermaid
gitGraph
    commit id: "A"
    commit id: "B (merge base)"
    branch feature
    commit id: "your change 1"
    commit id: "your change 2 (head)"
    checkout main
    commit id: "a teammate's work"
```

Comparing with the newest `main` would mix the teammate's work into your result.

**Analogy:** you and a friend copy the same notes, then each add pages. To see what *you* added, compare with the original notes, not with your friend's copy.

## Idea 2: roles and layers

Each file gets a role, and from it a layer: `client`, `server`, `shared`, `test` or `unclassified`. The role must have **evidence**, such as an import of `express`.

A folder name is only a hint. A folder called `server` proves nothing.

## Idea 3: skipping, and saying so

| File | What happens |
| --- | --- |
| `node_modules`, generated files | Skipped with a reason |
| Larger than 1 MB | Skipped, and reported as a limitation |
| More than 10,000 supported files | The rest is skipped, and reported |

Nothing disappears silently.

## Example

For `mern-orders`, F02 finds 16 files. It gives 13 of them to the parser. The other 3 are `package.json` files, which are read as settings.

**Where in the code:** `packages/engine/src/git/`

**Check yourself:** A teammate pushed 10 commits to `main` after you branched. Do they appear in your report? <details><summary>Answer</summary>No. The base is the merge base, so only changes on your branch count.</details>

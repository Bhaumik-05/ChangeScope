# Git References

> ChangeScope learning notes — Git ingestion and snapshot selection

## 1. What is a Git reference?

A Git reference (ref) is a readable name that points to a Git object, usually a commit. Instead of remembering a long commit hash, we can use a name such as `main` or `v1.0`.

```mermaid
flowchart LR
    M[main] --> C3[Commit C3]
    C3 --> C2[Commit C2]
    C2 --> C1[Commit C1]
```

The arrows between commits point toward their parents. Each commit points to a tree representing its repository snapshot.

**Why ChangeScope needs this:** Users select branches or commits to analyze. The ingestion engine must resolve those names into exact commit IDs before retrieving source code.

## 2. Branch references

A branch is a movable reference to the latest commit of a line of development. It is not a separate copy of the repository.

```mermaid
flowchart LR
    M[main] --> C2[Commit C2]
    F[feature] --> C3[Commit C3]
    C3 --> C2
    C2 --> C1[Commit C1]
```

When a new commit is made on `feature`, that branch advances; `main` remains unchanged.

Local branch references use names such as `refs/heads/main` and `refs/heads/feature`.

```bash
# List local branches
 git branch
# Resolve a branch to its commit ID
 git rev-parse --verify refs/heads/main
```

**ChangeScope application:** Resolve the selected base and target branches once, then use their commit IDs throughout the analysis. Branches can move while analysis is running, so repeatedly reading a branch name could produce inconsistent results.

## 3. HEAD and detached HEAD

`HEAD` identifies the currently checked-out revision. Normally it is a symbolic reference: a reference pointing to another reference.

```mermaid
flowchart LR
    H[HEAD] --> M[refs/heads/main]
    M --> C[Commit C2]
```

In detached HEAD state, HEAD points directly to a commit instead of a branch.

```mermaid
flowchart LR
    H[HEAD] --> C[Commit C2]
```

```bash
# Show the currently checked-out branch reference
 git symbolic-ref HEAD
# Get the current commit ID, including in detached HEAD state
 git rev-parse HEAD
```

`git symbolic-ref HEAD` fails in detached HEAD state; `git rev-parse HEAD` still works when a commit exists.

**ChangeScope application:** Do not assume that HEAD is the user's selected branch. The engine should analyze explicitly selected commits, regardless of the current checkout. Git can read historical files without switching branches.

## 4. Tags

Tags provide readable names for specific Git objects, usually release commits. Unlike branches, tags are intended to remain fixed, although they can be changed or deleted explicitly.

| Tag type | How it works |
| --- | --- |
| Lightweight | Reference directly to an object, usually a commit |
| Annotated | Reference to a tag object containing metadata and a pointer to another object |

```mermaid
flowchart LR
    L[Lightweight tag v1.0] --> C1[Commit C1]
    A[Annotated tag v2.0] --> T[Tag object]
    T --> C2[Commit C2]
```

**ChangeScope application:** Tags could be used to compare releases if release selection is supported. They are not essential for the first branch-and-commit analysis prototype.

To resolve either kind of tag to a commit, use the following PowerShell-compatible command:

```powershell
 git rev-parse --verify 'refs/tags/v1.0^{commit}'
```

The command fails if the tag cannot be resolved to a commit. This matters because tags can also point to non-commit objects.

## 5. Remote-tracking references

A remote-tracking reference records the last locally known position of a branch on a remote repository.

For example, `origin/main` is normally shorthand for `refs/remotes/origin/main`.

```mermaid
flowchart LR
    R[GitHub main] -. fetch updates .-> O[Local origin/main]
    O --> C3[Commit C3]
    M[Local main] --> C2[Commit C2]
    C3 --> C2
```

Local `main` and `origin/main` can point to different commits. Remote-tracking references are not live views of GitHub; Git updates them through operations such as fetching.

```bash
 git fetch origin
 git branch -r
 git rev-parse --verify refs/remotes/origin/main
```

**ChangeScope application:** When analyzing a locally cloned GitHub repository, fetch the required remote refs before resolving them if the user expects the latest remote state. Fetching alone does not merge changes into the local branch.

## 6. How references fit into the analysis engine

The following is a proposed ChangeScope workflow, extending the supplied Git reference material.

```mermaid
flowchart TD
    A[User selects base and target revisions] --> B[Resolve refs to commit IDs]
    B --> C[Retrieve both repository snapshots]
    C --> D[Extract Git diff]
    C --> E[Parse JS and TS source files]
    E --> F[Build dependency graphs]
    D --> G[Identify changed code entities]
    F --> H[Analyze potential impact]
    G --> H
```

Example: compare `origin/main` with `origin/feature` after fetching the required branches.

```powershell
$base = git rev-parse --verify 'refs/remotes/origin/main^{commit}'
$target = git rev-parse --verify 'refs/remotes/origin/feature^{commit}'

# List changed files between the two snapshots
 git diff --name-status $base $target
# Read a historical source file without checkout
 git show "${target}:src/user.service.ts"
```

These commands illustrate a direct snapshot comparison. For a pull-request-style comparison, use the merge base as the starting revision instead. In implementation, check command exit codes, validate revisions and handle missing files or unavailable commits explicitly.

## 7. What to remember before implementation

| Concept | Importance for ChangeScope |
| --- | --- |
| Reference | Converts readable revision names into object IDs |
| Branch | Movable pointer used for selecting revisions |
| HEAD | Current checkout; not necessarily the selected revision |
| Remote-tracking ref | Locally known remote branch position |
| Tag | Optional release-based analysis |
| Commit ID | Stable identifier for the exact snapshot being analyzed |

Use Git commands rather than reading or editing `.git/refs` directly: references may be packed or stored differently. There is no need to implement Git's reference storage mechanism ourselves.

**Scope:** Manual reference creation, `git update-ref`, symbolic-reference mutation and low-level storage details are intentionally omitted because the initial ChangeScope engine only needs to read and resolve revisions. The examples assume a local clone and conventional remote name `origin`; they do not prescribe a final ingestion architecture.

**Source:** [Pro Git — Git References](https://git-scm.com/book/en/v2/Git-Internals-Git-References), supplied excerpt. ChangeScope workflows and practical command examples are application-specific additions.

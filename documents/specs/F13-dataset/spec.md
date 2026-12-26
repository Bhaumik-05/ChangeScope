# F13 — Dataset: repository choice, SZZ labels and the feature run

**Status:** Building <!-- Draft → Approved → Planned → Building → Verified → Shipped -->
Approved: spec, Bhaumik-05, 2026-12-26
Approved: plan, Raj Mevawala, 2026-12-26
**Requirements:** FR-26. Runs the feature part of FR-27 over history (the features themselves are F12's; the embedding is F14's). Touches NFR-02, NFR-04, NFR-07, NFR-08, AC-08.
**Depends on:** Part A: F01 (Verified) only. Part B: F02 (Approved, not Shipped) for the change category; F12 (Not started, after gate G2) for the features.
**Owner:** Raj

## Goal

The team gets a labelled, reproducible dataset of commits from MERN repositories: each row says whether the commit later had to be fixed, and after Part B which category it is and what its 25 features are. Part A gives the SZZ labels that gate G1 asks for.

## Parts

| Part | Contents | Can be built | Criteria |
| --- | --- | --- | --- |
| **A** | Repository pinning, eligible commits, bug-fix detection, SZZ, a label for every eligible commit | Now | AC1–AC12, AC21–AC25, AC27 |
| **B** | Change category, sampling, hand check, feature run | Category and sampling after F02 is Shipped; feature run after F12 is Shipped | AC13–AC20, AC26 |

Part A merges on its own. F13 cannot be Verified or Shipped until Part B is done.

## In scope

- A versioned configuration: repositories, pinned head SHA of each, cut-off date, fix words, bug labels, sample sizes, random seed and, for each repository, extra commits to skip in blame
- Eligibility of commits (SRS §4.6 rules 1–4)
- Bug-fix detection from commit messages and GitHub issues
- Our own blame-based SZZ and the label of each eligible commit
- The change category of a commit (SRS §4.2), computed in the engine, which F12 reuses
- Sampling, the hand check of labels and the run of F12's features over the sampled commits
- A summary with counts and class balance per repository and category

## Out of scope

- The 25 feature formulas and history metrics (F12, FR-08)
- Code snippets, the GraphCodeBERT embedding and PCA (F14)
- Splits, training and evaluation (F14)
- Storing source code, diffs, commit messages, issue text, author names or email addresses in the dataset
- BugsJS (SRS §4.6)
- Changes to `packages/contracts`. The dataset row is internal to M07.

## Behaviour

`DatasetBuilder` is Python, in `services/intelligence/` (architecture, M07). It calls Git with an argument list, never through a shell, and never executes, installs or imports anything from an analyzed repository (NFR-01). It reads history from a full local clone. The network is used only to clone and to read GitHub issues and pull requests.

### Repositories and reproducibility

The repositories are those listed in SRS §4.6. For each, the configuration pins one head SHA; only commits reachable from it are read. One **cut-off date** is the date of the snapshot: a commit is old enough when its committer time is at least 180 days before it (rule 3).

A repository is accepted only if it uses React, Express and MongoDB (manifest dependencies `react`, `express` and `mongoose` or `mongodb` in any `package.json` at the pinned head), has at least 300 commits touching supported code, and its licence is recorded (SRS §4.6.1). The 300 are non-merge commits that change a supported file, over the selected period: all history reachable from the pinned head. A rejected repository is reported with the failed condition. Labelling may run on one or two repositories, for example for G1; sampling needs at least three accepted ones and fails otherwise.

The same configuration and the same cached GitHub answers give a byte-identical label file, rows sorted by repository and then SHA, with run timestamps kept outside it (NFR-04). Git is run with system and global configuration disabled and with diff and blame options given explicitly; the Git version is recorded in the run metadata.

### File terms used by Part A

| Term | Meaning |
| --- | --- |
| Supported file | `.js`, `.ts`, `.jsx`, `.tsx`, `.html`, `.css` |
| Code file | `.js`, `.ts`, `.jsx`, `.tsx` |
| Test file | The name matches `*.test.*` or `*.spec.*`, or a folder on the path is `__tests__`, `__mocks__`, `test`, `tests`, `e2e` or `cypress` |
| Generated file | A folder on the path is `node_modules`, `dist`, `build`, `out`, `coverage` or `.next`, or the name ends in `.min.js` or `.min.css` |

The test rule here only decides which commits and lines SZZ looks at. It assigns no role or layer (F02 does that).

### Eligible commits

A commit is eligible when all of these hold:

1. It has exactly one parent (no merge commit, no root commit).
2. It changes at least one code file that is neither a test nor a generated file. So commits of only tests, documentation, generated files, HTML or CSS are excluded.
3. It changes at most 50 supported files.
4. It is old enough (above).

### Bug-fix commits

A commit is a **fix candidate** when it has one parent, changes at most 50 supported files and either:

- its message holds one of the whole words `fix`, `fixes`, `fixed`, `bug`, `bugs`, `bugfix`, `hotfix` in any case (configurable), or
- it closes a GitHub issue of the same repository that carries a bug label: by default a label with `bug` or `bugs` as a whole word (`bug`, `type: bug`, `kind/bug`, not `debug`), in any case; labels that negate it, such as `not a bug`, are listed in the configuration and ignored. "Closes" means GitHub's closing keywords in the commit message, or the closing link of a **merged** pull request that landed as this single commit (a squash merge or a one-commit pull request). A pull request that landed as several commits gives none of them its closing link; each needs its own message.

**Limitation:** because of this rule, and because SZZ sees only the fixes found above, a fix can be missed and the commit that introduced its bug can be labelled `0`. A `0` means "no fix was traced to this commit", not "this commit has no defect". Every summary says so.

A fix candidate may be younger than 180 days, and need not be eligible itself.

The cache holds only derived fields: issue numbers, label names, issue creation time, the commit's pull request, its merged state and its closing links. Issue text, pull request bodies and author names are parsed when fetched and not stored. The token is read from an environment variable and is never written to a file or a log. A failed issue or pull request lookup, or a missing token for an answer that is not cached, records the commit as `ISSUE_UNKNOWN`; it can still be a candidate by its message. While any lookup is unknown, the run writes `labels.partial` instead of the label file and exits with a non-zero code, unless it is told to accept unknowns; then the label file is written and the summary gives the count.

### SZZ

For each fix candidate, against its parent:

1. Take the lines that the fix removed or changed in supported files that are neither test nor generated files.
2. Drop a line that is blank or holds only a comment, and the lines of a hunk whose old and new text are equal once all whitespace is removed (formatting).
3. Run `git blame` on the parent for the remaining lines, ignoring whitespace (`-w`), following moved and copied lines (`-M -C`), and skipping the commits of `.git-blame-ignore-revs` at the pinned head, if present, and the extra commits the configuration lists for that repository (formatting-only commits), each by its full SHA. The two lists are combined. A listed SHA that is not in the clone fails that repository with `UNKNOWN_REVISION`. A change to the list changes the label-rule version.
4. The commits found are **inducing candidates**. If the fix closes bug issues, drop those committed after the earliest such issue was created.

A fix that only adds lines yields no inducing commit. The summary counts such fixes.

### Labels

Every eligible commit gets a label: `1` if it is an inducing candidate of at least one fix, else `0`. A `1` records the SHAs of the fixes and, for each, whether it was found by `message`, `issue` or both. Inducing commits that are not eligible get no row and are counted by the reason. Labels are estimates (AC-08); every summary says so.

### Part B: category, sampling, hand check

**Category.** The engine computes it from the changed code files without test files, by the roles F02 gives them at the commit (at the parent for a deleted file), exactly as SRS §4.2 says. Here "test file" means F02's `test` role. The Python side asks the internal runner and does not reimplement it. `UNSUPPORTED` commits are not sampled.

**Sampling.** A period is a calendar quarter of the committer time (UTC). The configuration gives a sample size per category, at least 800 `SERVER`, 800 `CLIENT` and 400 `MIXED`, 2,000–5,000 in total. Inside a category the size is shared over repository and period in proportion to their eligible commits, by largest remainder, ties in repository and period order. Each cell is drawn at random with the configured seed, without looking at the label, so the natural share of defect-inducing commits is kept. No repository may supply more than half of all rows; this overrides proportion, and the excess goes to the other repositories in the same way. A shortfall is counted on rows whose feature run succeeded, is reported with the numbers, and is never filled by repeating a row.

**Hand check.** A seeded sample of at least 100 defect-inducing rows, at least 30 of each category, is written with the commit and fix SHAs for a developer to judge as `correct`, `wrong` or `unsure`. If fewer rows exist, all are taken and the shortfall reported. The report gives the share of each, overall and per category, and says that it does not measure missed defects. F13 is not Verified until the judgements and report for the real dataset are filled in.

**Layers and file types.** File types are the extensions of the changed supported files. Layers (Part B) are the F02 layers of the changed supported files at the commit, at the parent for a deleted file, sorted without repeats; test files are included.

**Feature run.** For each sampled row the runner computes F12's features from the parent to the commit. A feature may use only history up to the parent; fixes decide the label and nothing else. All rows carry one engine version and one feature-schema version; a row made with another version is computed again. A missing feature stays missing, with its reason. A commit whose analysis fails or exceeds a limit (SRS §5.1) is kept as a failed row with its error code, and counted. The run processes commits in parallel, saves after each, and continues after an interruption.

### Outputs

| File | Columns |
| --- | --- |
| Labels (Part A) | repository, parent SHA, head SHA, commit time, file types, label, label source, fix SHAs, label-rule version |
| Dataset (Part B) | the label columns, category, layers, engine version, feature-schema version, 25 feature values, missing inputs, row status |
| Summary | per repository (Part A) and per category (Part B): eligible, fixes, defect-inducing, clean, class balance, and every exclusion by reason |

## Edge cases

| Case | Expected result |
| --- | --- |
| Shallow or partial clone | `SHALLOW_CLONE`, no labels for that repository |
| Pinned SHA not in the clone | `UNKNOWN_REVISION`, the run stops for that repository |
| Merge or root commit that mentions a fix | Not a fix candidate |
| Fix that changes more than 50 supported files | Not a fix candidate |
| Fix that changes only tests, or only comments | No inducing commit |
| Lines moved to another file, later fixed | Traced to the commit that wrote them |
| Rename with no content change | No lines to trace; the rename commit is not blamed |
| Commit induces bugs found by several fixes | One row, label `1`, all fix SHAs |
| The fix removes lines of a commit that is too young | That commit gets no row |
| `git blame` fails for one file | The fix records `BLAME_FAILED` with the path; other files are traced; the summary counts it |
| GitHub rate limit or outage | Saved work is kept; the run resumes later |
| A category has too few eligible commits | Shortfall reported; SRS §4.5 decides later whether it is validated |

## Acceptance criteria

Tests use small repositories built by script, with expected results worked out by hand, and recorded GitHub answers. No test uses the network.

**Part A**

- **AC1** (FR-26) Given a repository with a commit `A` that adds a faulty line in `server/a.ts` and a later commit `F` "fix: total" that changes that line, both `A` old enough, then `A` has label `1` with `F` and source `message`, and every other eligible commit has label `0`.
- **AC2** (FR-26, must not) Given a fix that changes only a comment, a blank line, the indentation of a line, or only a `*.test.ts` file, then it makes no commit defect-inducing.
- **AC3** (FR-26, must not) Given commits "prefix the path" and "add fixtures" with no bug issue, then neither is a fix candidate.
- **AC4** (FR-26) Given one merge commit, one root commit, one commit of only Markdown, one of only CSS, one of only tests, one of only `dist/` files, one that changes 51 supported files and one that changes 50, then only the last is eligible, and the summary counts each exclusion by reason.
- **AC5** (FR-26) Given a cut-off date, then a commit 179 days older has no row, a commit 180 days older has one, and a fix 10 days older still labels an old commit.
- **AC6** (FR-26) Given a commit whose message has no fix word and whose pull request closes an issue labelled `bug`, then it is a fix with source `issue`; with the label `enhancement` instead, it is not.
- **AC7** (FR-26, must not) Given a fix that closes a bug issue, then a blamed commit made after the issue was created is not marked defect-inducing by that fix.
- **AC8** (FR-26) Given a faulty line moved to another file and fixed there, then the commit that first wrote it is labelled, not the commit that moved it.
- **AC9** (FR-26) Given a fix that only adds lines, then no commit is labelled by it and the summary counts it.
- **AC10** (NFR-04) Given the same configuration and cached answers, two runs, one of them interrupted and resumed, give byte-identical label files.
- **AC11** (NFR-06) Given a shallow clone, then `SHALLOW_CLONE` and no label rows. Given a failed issue lookup, then `ISSUE_UNKNOWN` is reported and the labels are not written as final.
- **AC12** (NFR-02) Given any output, cache file or log of a run with a token and with authors in the history, then it holds no token, email address, author name, commit message, issue text, pull request body or source text.
- **AC21** (FR-26, SRS §4.6.1) Given one accepted repository, one without Express, one with 299 commits touching supported code and one with no recorded licence, then the last three are rejected with their reason, labelling the first succeeds, and sampling fails for having fewer than three.
- **AC22** (FR-26, must not) Given a merged pull request of three commits that closes a bug issue, none with a fix word, then none is a fix. Given an unmerged pull request, or an issue labelled `debug`, then no fix comes from it.
- **AC23** (FR-26) Given a label row for a commit that changes `a.ts` and `b.css`, then its repository, parent SHA, head SHA, commit time, file types, label source, fix SHAs and rule version equal the hand-written values.
- **AC24** (NFR-06) Given a missing token and no cache, then `labels.partial`, a non-zero exit and no label file. When told to accept unknowns, the label file is written and the summary counts them.
- **AC25** (FR-26) Given a fix for which blame fails on one of two files, then `BLAME_FAILED` is recorded with its path, the other file is still traced and the summary counts the failure.
- **AC27** (FR-26) Given a faulty line that a later formatting-only commit rewrapped and a fix then changed, and that formatting commit listed in the repository's configuration but not in `.git-blame-ignore-revs`, then the commit that wrote the line is labelled `1` and the formatting commit is not labelled by that fix. Without the entry, the formatting commit is labelled. The entry of one repository has no effect on another.

**Part B**

- **AC13** (FR-26) Given commits that change only server files, only client files, both, only shared files, and only HTML, then their categories are `SERVER`, `CLIENT`, `MIXED`, `MIXED` and `UNSUPPORTED`, and no `UNSUPPORTED` commit is sampled.
- **AC14** (FR-26) Given a set of eligible commits and a seed, then the sample is the same on every run, does not change when only the labels change, draws from each repository, category and period in proportion, and no repository supplies more than half.
- **AC15** (FR-26) Given too few `MIXED` commits for the target, then the summary reports the shortfall and no commit appears twice.
- **AC16** (FR-26) Given a labelled and sampled dataset, then the summary gives sample counts and class balance for each category and repository.
- **AC17** (AC-08) Given at least 100 defect-inducing rows with at least 30 per category, then the hand-check file holds such a sample, and filled-in judgements give the shares of `correct`, `wrong` and `unsure` per category. Given only 10 `MIXED` rows, then all 10 are taken and the shortfall is reported.
- **AC18** (FR-27, NFR-08) Given a sampled commit, then its 25 values equal those the engine gives for the same parent and head, and no feature is calculated in Python.
- **AC19** (FR-27, must not) Given a sampled commit, then adding later commits, including its fix, to the repository changes none of its feature values.
- **AC20** (FR-27, NFR-06) Given a commit that exceeds the analysis time limit, and one with a missing input, then the first is a failed row with its code and the second keeps the value missing with its reason; neither has a zero in its place, and an interrupted run computes no finished row again, except rows made with another engine or schema version, which are all computed again.
- **AC26** (FR-26) Given a commit that changes a server file and deletes a client test file, then its row has the hand-written category, layers and file types.

No row of SRS §3.5 is about FR-26. The FR-29 row belongs to F15.

## Open questions

Settled with the owner on 2026-12-26: label all eligible commits before categories exist; a fix is a matching message or a closed bug issue; own blame-based SZZ; natural class balance; a multi-commit pull request's closing link is ignored, accepting that missed fixes can leave buggy commits labelled `0`.

The items below are this draft's proposals. None blocks approval, but the reviewer should accept or change each.

1. **Hand check of clean rows.** Proposed: judge defect-inducing rows only, because "no later fix exists" cannot be checked by reading one commit. The error rate then says nothing about missed defects.
2. **Fix words.** Proposed: the whole words listed under "Bug-fix commits". `fix typo` is accepted; SZZ then drops comment changes.
3. **Test and generated files in Part A** are decided by name and folder, unlike F02 roles. Part B applies F02's test role before the category, so a row can drop out there.
4. **Period** for sampling: a calendar quarter.
5. **Where the category function lives.** Proposed: F13 adds it to `packages/engine/src/features/` and F12 reuses it. F12 has no spec yet.
6. **Python setup.** Use Python 3.14, locally and in CI. The plan must add a CI step for the Python tests, because `pnpm check` does not run them, and check that the libraries it needs support 3.14.
7. **Time.** `git blame -C` on the five repositories may be slow. The plan should measure it on one repository first.

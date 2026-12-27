# F13 — Plan

## Approach

`DatasetBuilder` is a command-line program in a new Python project, `services/intelligence/`. The second task already runs end to end: configuration in, one local repository, fixes found by message, blame, `labels.jsonl` out. Rules are then added one at a time. GitHub comes after SZZ, because a message-only run is useful without it.

- **History in one call.** One `git log --raw -z` gives every commit's parents, committer time, message and changed paths. Eligibility and message fixes are pure functions over that list. The message is dropped once it has been read for fix words and closing keywords.
- **One Git runner**, with an argument list, no `GIT_*` variables from the caller, `GIT_CONFIG_NOSYSTEM=1`, an empty `GIT_CONFIG_GLOBAL`, an empty attributes file, `core.fsmonitor=false`, `GIT_NO_LAZY_FETCH=1`, `--no-replace-objects` and explicit diff and blame options.
- **Blame the whole file, then pick the lines.** Blaming only the changed lines (`-L`) is the obvious design and gives wrong answers for moved code (see Experiments).
- **Comments** are found with Tree-sitter on the parent's text, not with patterns: `//` occurs in URLs and template strings.
- **GitHub by listing, not per commit.** Merged pull requests and issues are listed 100 at a time through GraphQL and matched to commits locally. Looking up each commit costs about 100 times more of the hourly allowance.
- **Resume.** Each traced fix and each GitHub page is appended to a JSON Lines cache as soon as it is done. A torn last line is ignored. The label file is built from the cache at the end, sorted, so the order of the work does not matter.

**Rejected:** PyDriller or another SZZ library, because the spec asks for our own and they hide the blame options. **Rejected:** GitHub's REST API, which has no closing links of a pull request.

## Experiments

Run on 26 December 2026 outside the repository, on Windows with Git 2.52 and Python 3.14, with clones of the five repositories. Linux was not tried; CI does that.

| Question | Result |
| --- | --- |
| Do the libraries support Python 3.14? | Yes. `tree-sitter` 0.27.0 and its JavaScript, TypeScript, HTML and CSS grammars, `pytest`, `ruff` and `mypy` install on Windows, and Linux wheels of the five Tree-sitter packages exist. For F14 and F15, pip also finds wheels of `xgboost`, `shap`, `scikit-learn` and `fastapi`. PyTorch was not checked. |
| `uv` 0.14.0 with a lockfile | Syncs and runs `pytest` on 3.14 |
| `blame -M -C -L <line>` on a short line in a moved function | **Names the commit that moved it.** Git needs 40 letters and digits to accept a copy, and `-L` leaves it only that line to count. Blaming the whole file names the commit that wrote it. |
| The same, when the whole moved block is under 40 letters and digits | Names the moving commit even with the whole file. Lowering the limit (`-C1`) finds it, but could also link unrelated short lines. |
| `--ignore-rev` on a commit that rewrapped one line into four or six | Every new line goes to the commit that wrote it |
| `--ignore-rev` on a commit that itself added the line | **Blame still names the ignored commit**, so listed commits must also be dropped from the result |
| Comments | Correct for block comments, JSX `{/* */}`, `//` in a URL, in a template string and in JSX text, and beside a syntax error. In HTML, a script must be parsed separately, which works. |
| GitHub, one lookup per commit | 106 points for 100 commits, of 5,000 an hour: about 2 hours for LibreChat |
| GitHub, listing | 1 point and 1 to 5 s for 100 pull requests or issues. The five repositories have about 14,900 merged pull requests and 10,900 issues: about 260 requests, roughly 10 minutes |
| Squash or rebase? Both give a merge SHA with one parent | If the **parent** of that commit belongs to the same pull request, it was a rebase. Checked on 18 pull requests with several commits: 17 squashes, 1 rebase. |
| One-commit pull request landed with a merge commit | Its `headRefOid` is the landed commit. In idurar 44 of 44 are in the history, in LibreChat 4 of 40, in Overleaf 0 of 35. So the SHA must be looked up in the clone, and a missing one gives no link. |

**Time of blame** (question 7), from a random sample at 3 workers. The totals are extrapolated, and are upper bounds because files without a removed line are skipped. The two pairs LibreChat and GrowthBook, and Overleaf and idurar, ran at the same time in the first round; Overleaf was measured alone later.

| Repository | Fixes by message | Files to blame | Median | 95% | Estimated total |
| --- | --- | --- | --- | --- | --- |
| LibreChat | 4,862 | 27,132 | 0.25 s | 1.2 s | 57 min |
| GrowthBook | 1,652 | 9,003 | 0.17 s | 1.3 s | 18 min |
| Overleaf | 1,552 | 3,327 | 0.14 s | 0.5 s | 3 min |
| idurar | 267 | 950 | 0.05 s | 0.2 s | under 1 min |

**Rough labels** (message fixes only, comments not dropped, no issue data): idurar 423 of 876 eligible commits labelled `1` (48%), VRMS 407 of 1,465 (28%). Two runs on idurar gave the same result. Either repository alone passes the 100 commits of gate G1.

## Readings of the spec

The spec is open here, or the experiments showed a gap. **Approving the plan approves these**; no criterion changes.

| Point | Reading |
| --- | --- |
| AC8, "a faulty line moved to another file" | Holds when the moved block has at least 40 letters and digits, Git's limit. A smaller block is blamed on the commit that moved it. The summary states this limitation, and the AC8 test uses a larger block with a short faulty line. |
| "Skipping" listed commits in blame | A listed commit is also dropped if blame still names it. The fix counts it. |
| Changed files and the limit of 50 | Renames are found at 50% similarity, and a rename counts as one file |
| "The commit's pull request" in the cache | Its number, merge SHA, head SHA, commit count and whether it landed as one commit |
| `ISSUE_UNKNOWN` when the pull request list is incomplete | Every commit that could be a fix candidate and for which no pull request was found yet is unknown |
| A closing keyword that names a pull request, or an issue that was deleted or moved | Not an issue of the repository: no fix, and not unknown |
| Bug labels | Those the issue carries when it is fetched. The cache fixes them for later runs. |
| `danny-avila/LibreChat` | GitHub now calls it `LibreChat-AI/LibreChat`. The dataset keeps the SRS name; "same repository" is decided by GitHub's repository ID. |
| Cut-off date | An instant in UTC. Proposed: `2026-12-26T00:00:00Z`. |
| File formats | Labels and dataset: JSON Lines, sorted keys, LF. A missing feature is `null` with its reason, which CSV cannot tell from an empty text. Hand check: CSV, because a person fills it in. |

GitHub detects no licence for GrowthBook (`NOASSERTION`). Raj reads its licence file and records it by hand in T10. Until then the repository is rejected, as AC21 says.

## Files

| Path | Change |
| --- | --- |
| `services/intelligence/pyproject.toml`, `uv.lock`, `.python-version` | New. Python 3.14, exact versions, `ruff`, `mypy --strict`, `pytest` |
| `services/intelligence/src/cs_intelligence/dataset/` | New. `cli.py`, `config.py`, `git.py`, `history.py`, `rules.py` (files, eligibility, fix words), `lines.py` (diff lines, comments, whitespace), `blame.py`, `github.py`, `cache.py`, `labels.py`, `summary.py`; Part B adds `runner.py`, `sampling.py`, `hand_check.py`, `feature_run.py` |
| `services/intelligence/tests/` | New. `repo_builder.py` builds repositories with fixed identities and dates; recorded GitHub answers hold invented names only |
| `services/intelligence/datasets/v1/` | New. `config.toml`, the summary and the hand-check file, which are committed. They hold no source text or personal data. |
| `.gitignore` | `services/intelligence/data/` (clones, cache, label and dataset files), `.venv/`, `__pycache__/` |
| `.github/workflows/check.yml` | A second job, `python`, on Ubuntu and Windows |
| `package.json` | `check:py`, which runs the four Python checks. `pnpm check` stays free of Python. |
| `packages/engine/src/features/category.ts` | Part B. Category and layers of a change |
| `apps/runner/src/main.ts` | Part B. `categories` and `features` commands |
| `CLAUDE.md` | Commands and layout (T1, T10, T16) |
| `documents/decisions/0004-python-setup.md` | Written with this plan, Proposed |

## Contract changes

None. The dataset row is internal to M07. The two runner commands of Part B print an internal shape that Python checks when it reads it.

## Tasks

Each task is one commit and leaves `pnpm check` and, from T1, `pnpm check:py` passing. Tests are in `services/intelligence/tests/` unless a path is given.

**Part A** (T1 to T10, one or more pull requests, can start now)

- [x] **T1** The Python project, lockfile, `check:py`, the CI job and the test repository builder. `setup-uv` is pinned to a commit SHA. Show once on the pull request that a failing Python test turns both jobs red, and record the link here. Test: `test_repo_builder.py` (same SHAs on every run and system). Done: with a failing test both `python` jobs failed at the `pytest` step, on pull request 33: https://github.com/Bhaumik-05/ChangeScope/actions/runs/51931425725
- [x] **T2** Thin path, end to end: configuration, Git runner, history, message fixes, whole-file blame, `labels.jsonl`. Whole words only. Test: `test_end_to_end.py`, `test_fix_words.py`. Covers: AC1, AC3
- [x] **T3** The four eligibility rules, the cut-off, the full label row and the summary with every exclusion by reason and the two standing notes (labels are estimates; what `0` means). Test: `test_eligibility.py`, `test_label_row.py`. Covers: AC4, AC5, AC23
- [x] **T4** Which lines count: comments, blank lines, whitespace-only hunks, test and generated files, fixes that only add lines. The comment cases of the experiment become a table test. Test: `test_lines.py`. Covers: AC2, AC9
- [x] **T5** Blame in full: moved lines, renames, ignored commits from both lists, `UNKNOWN_REVISION` for a listed SHA that is not in the clone, `BLAME_FAILED`. One test shows that the short line in a moved function goes to its writer. Test: `test_blame.py`. Covers: AC8, AC25, AC27
- [x] **T6** Accepting a repository: dependencies in any manifest, 300 commits, licence, pinned SHA, shallow and partial clones; and the check that sampling needs three. Test: `test_repositories.py`. Covers: AC21, AC11 (clone half)
- [x] **T7** GitHub: the two list queries with paging, the cache, closing keywords, bug labels, squash against rebase, and the rule about the date of the issue. Test: `test_github.py`, on recorded answers. Covers: AC6, AC7, AC22
- [x] **T8** Failures and resuming: `ISSUE_UNKNOWN`, `labels.partial`, exit codes, accepting unknowns, rate limit, an interrupted run (also inside a cache line). The label-rule version and the ignore list are part of the cache key. Test: `test_resume.py`. Covers: AC10, AC24, AC11 (issue half)
- [x] **T9** Confidentiality: a full run, a failing run and a rate-limited run with marker strings as token, author, email, message, issue text, pull request body and source. Every output, cache and log file is searched for them, and so is the terminal output. Test: `test_confidentiality.py`. Covers: AC12
- [ ] **T10** The real configuration (`datasets/v1/config.toml`): five repositories, pinned SHAs, cut-off, licences, and formatting commits found by looking at the commits blamed by the most fixes. Then label idurar and VRMS for gate G1, twice, and compare the files. Record counts and times here, and label the other three if the time allows. A developer judges 20 random commits labelled `1` from idurar and VRMS; if more than a third are wrong, stop and revise the label rules (see "Riskiest assumption"). Record the result here. Update `CLAUDE.md`. Test: the two runs are byte-identical and at least 100 commits are labelled. Covers: AC10 (on real data), gate G1
  - **Gate G1 run** (26 December 2026, Windows, Git 2.52.0): both runs exit 0 and are byte-identical, `labels.jsonl` and summary (labels SHA-256 `07257622b4d4…`). No unknown lookup, no blame failure. 2,344 rows, 817 labelled `1`, so the 100 commits of G1 are passed.

    | Repository | Eligible | Fixes | Labelled `1` | Fixes that only add lines |
    | --- | --- | --- | --- | --- |
    | idurar | 877 | 302 | 422 (48%) | 19 |
    | VRMS | 1,467 | 423 | 395 (27%) | 19 |

    Times: 145 s for the first run, with message fixes already traced; 245 s for the second, with only the GitHub answers cached.
  - **WARNING: the developer check of 20 labels is NOT done** (1 of 20 rows judged, in `services/intelligence/datasets/v1/early_check.csv`). The AI pre-check (`early_check_ai.csv`) found **9 of 20 wrong, over the limit of 7**. It is not a developer check and does not count towards this task or AC17. The developer check, and any rule changes it calls for, must happen before Part B.
  - **Paused** (27 December 2026) until the features Part B depends on are done. Also open: the run over all five repositories is unfinished (`services/intelligence/data/cache` lets it resume), so LibreChat, GrowthBook and Overleaf have no recorded counts and their formatting commits are not looked for. GrowthBook's licence was recorded from its `LICENSE` file by Claude Code, not read by a developer.

**Part B** (T11 to T13 after F02 is Shipped, T14 to T16 after F12 is Shipped)

- [ ] **T11** `changeCategory` and the layers in the engine, and `runner categories <path>`, which reads commit pairs from standard input and prints one JSON line each, so Node starts once. Measure it on 100 LibreChat commits before running it on all. Test: `packages/engine/test/features/category.test.ts`, `apps/runner/test/categories.test.ts`, `test_categories.py`. Covers: AC13, AC26
- [ ] **T12** Sampling: quarters, largest remainder, the half limit, shortfall, and the summary per category. A test flips every label and expects the same sample. Test: `test_sampling.py`. Covers: AC14, AC15, AC16, AC21 (on real sampling)
- [ ] **T13** The hand-check file and the report of its judgements. Test: `test_hand_check.py`. Covers: AC17
- [ ] **T14** `runner features` around F12's function, and the dataset row. The test compares with the engine's own result, and adds later commits, including the fix, to show that no value changes. Test: `apps/runner/test/features.test.ts`, `test_feature_run.py`. Covers: AC18, AC19
- [ ] **T15** The run over all sampled commits: parallel, time limit, failed rows, missing inputs, resuming, and a new engine or schema version. Test: `test_feature_run_resume.py`. Covers: AC20
- [ ] **T16** The real dataset: a pilot of 100 commits first (over 20 s per revision triggers the response in the roadmap), then the full run, then the hand check by a developer. Commit the summary and the judgements. Test: the summary has no unexplained shortfall. Covers: AC16 and AC17 on real data

Part B is outlined, not final: F02 is not shipped and F12 has no spec. Before T11 and before T14, read what was shipped and correct the task here first.

## Riskiest assumption

**That SZZ labels carry enough signal.** The rough run labels 48% of idurar's eligible commits as defect-inducing. That is high, and a fix that also refactors blames many innocent commits. The spec measures this only in the hand check, at the end of Part B, after the long feature run. So in T10 a developer also judges 20 random commits labelled `1` from idurar and VRMS. If more than a third are wrong (7 or more of the 20), stop and revise the label rules before Part B. The spec does not ask for this early check, and it does not replace AC17.

Second: the cost of the category in Part B. F02 decides a role from the whole snapshot, and every eligible commit needs its category before sampling, which is many more commits than the 2,000 to 5,000 sampled. T11 measures this first. If it is too slow, results are cached by blob ID, or the pool is reduced by a seeded draw, which would need a change to the spec.

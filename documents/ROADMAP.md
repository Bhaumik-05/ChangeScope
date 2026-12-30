# ChangeScope implementation roadmap

It follows [SRS 3.0](SRS01.md) and the [architecture](architecture/README.md). It assumes that weeks 1 and 2 in the README count towards the 12 weeks in AC-10.

## Where to start

Start with the analysis engine, but build its foundation (F01) before M02.

1. **F01 in week 3, all three together.** Shared types, one small MERN fixture with a known answer, and automatic checks. Without these, three people cannot work on the engine at the same time.
2. **Then F02, F03 and F05 in parallel**, one person each. They meet at the shared types.
3. **Start choosing and labelling dataset repositories early.** Labelling needs only Git history, not the engine, so it can begin whenever person A or B has time from week 4.

Nothing else can sensibly come first. ML needs the engine to calculate its features, the dashboard needs real reports to show, and the backend only stores and serves what the engine produces.

## Schedule

A, B and C are the three developers. Write your names here: A = , B = , C = .

| Week | A | B | C | Gate at the end |
| --- | --- | --- | --- | --- |
| 3 | F01 | F01 | F01 | |
| 4 | F02 | F03 | F05 on hand-written data | |
| 5 | F06 | F04 | F05 on real data | **G1** indexing works |
| 6 | F08 | F11 | F07 | |
| 7 | F08 | F10 | F09 | **G2** engine complete |
| 8 | F12 | F13 | F20 on saved reports | |
| 9 | F14 | F17 | F19 | **G3** model and screens |
| 10 | F15 | F17 | F18 | |
| 11 | F16 | F21 | F20 connected to the API | **G4** feature freeze |
| 12 | Defects, evaluation report, demo | same | same | |

## Features

| Feature | Content | Needs |
| --- | --- | --- |
| F01 | Workspace, contracts, fixtures, CI, internal runner | |
| F02 | Git: revisions, files, snapshots, diffs | F01 |
| F03 | Parsing and entities | F01 |
| F04 | JS/TS links with evidence | F03 |
| F05 | Graph, in-memory store, indexing | F01; F02–F04 to finish |
| F06 | Change detection | F02, F03 |
| F07 | Impact and evidence paths | F05, F06 |
| F08 | Scores and engine report | F06, F07 |
| F09 | Test recommendation | F04, F07 |
| F10 | HTML and CSS links | F04 |
| F11 | Express, HTTP and MongoDB links | F04 |
| F12 | History metrics and 25 features | G2 |
| F13 | Dataset: repository choice and SZZ labels for server, client and mixed commits, then the full feature run | Labels: nothing. Features: F12. |
| F14 | Training, Model A/B/C comparison, evaluation per change category | F13 |
| F15 | Prediction service and SHAP | F14 |
| F16 | Gemini explanations | F08, F17 |
| F17 | PostgreSQL, API, queue, worker, Neo4j | F08 |
| F18 | Sign-in, repositories, access | F17 started |
| F19 | Graph explorer, on saved data first | F05 |
| F20 | Report screens on saved engine reports; connected to the live API in week 11 | F08 |
| F21 | CLI | F08 |

## Gates

A gate is passed by a working demonstration.

| Gate | Must be shown |
| --- | --- |
| G1 | The runner indexes `mern-orders` and lists entities, links and unresolved references. At least 100 commits are labelled by SZZ. |
| G2 | The SRS §3.4 example and all engine rows of §3.5 pass. 100 links from two real MERN projects are checked by hand and the result is recorded. Time per revision is measured on LibreChat. The engine version for the dataset is frozen. |
| G3 | Models A, B and C are compared for server, client and mixed changes. The dashboard shows saved engine reports. |
| G4 | The full path works on a real public MERN repository. |

## How one feature is built

| Step | Command | Result | Who decides |
| --- | --- | --- | --- |
| 1 | `/cs-spec F02` | `spec.md` | |
| 2 | `/cs-approve F02` | Spec approved | A teammate who did not write it |
| 3 | `/cs-plan F02` | `plan.md` with small tasks | |
| 4 | `/cs-approve F02` | Plan approved, code unlocked | The owner |
| 5 | `/cs-build F02`, once per task | Failing test, code, passing test, commit | |
| 6 | `/cs-verify F02` | Each acceptance criterion checked | |
| 7 | `/cs-ship F02` | Pull request | A teammate reviews and merges |

Run `/clear` between steps. Use one branch per feature, such as `raj/F02-git-ingestion`, and merge at least weekly. A change to `packages/contracts` gets its own small pull request, because it affects everyone.

**Done** means that every acceptance criterion has a passing test or is listed as unmet in `follow-ups.md`, `pnpm check` passes, limitations are reported and a teammate has approved.

## Risks

| Risk | Early sign | Response |
| --- | --- | --- |
| The engine is late | G1 missed | Move F10 after G2 |
| Building the dataset takes too long | The 100-commit pilot in week 8 averages more than 20 s per revision | Run it on all three computers, cache parsed files, and prefer older revisions, which are smaller |
| A category has too few reliable labels | Label check in week 8 | Add another MERN repository that meets SRS §4.6. If it still fails, return `UNSUPPORTED` for that category and report it. |
| Too few links are found on real projects | Accuracy check at G2 | Fix the most common unresolved reason first |
| Engine rules change after the dataset is built | A request after week 7 | Collect such changes and rebuild at most once |
| The backend has only three weeks | F17 not usable by week 10 | Reduce polish in F20 first, then drop FR-32. Record each cut as a decision. |

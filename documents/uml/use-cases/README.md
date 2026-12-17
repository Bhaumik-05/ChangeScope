# ChangeScope use cases

[Software requirements specification v2.0](../../SRS00.md)

The Developer uses ChangeScope to explore JS/TS backend dependencies and assess changes. GitHub Platform supplies authentication and remote repository data. Claude API provides explanations and test suggestions. Model training and evaluation run offline, outside this application boundary.

![ChangeScope application use case diagram with 18 use cases and three actors](ChangeScope-UML-Use-Case.png)

## Relationships

| Source | Relationship | Target | Purpose or condition |
| --- | --- | --- | --- |
| UC-06 | «include» | UC-08 | Assess change impact. |
| UC-06 | «include» | UC-07 | Rank existing tests, allowing an empty result. |
| UC-09 | «include» | UC-18 | Explain the prediction using SHAP. |
| UC-09 | «extend» | UC-06 | Estimate defect risk when a compatible model and features are available. |
| UC-10 | «extend» | UC-06 | Explain findings when Claude and sufficient analysis evidence are available. |
| UC-11 | «extend» | UC-06 | Suggest scenarios when Claude and sufficient change evidence are available. |

## Use case descriptions

### UC-01 — Sign In with GitHub

**Summary**  Start a secure ChangeScope session.

**Actors**  Developer, GitHub Platform

**Preconditions**  A GitHub account is available.

**Description**  Authorize ChangeScope through GitHub. ChangeScope verifies the response and opens the dashboard.

### UC-02 — Sign Out

**Summary**  End the current ChangeScope session.

**Actors**  Developer

**Preconditions**  An active session exists.

**Description**  ChangeScope invalidates the session and clears its credentials. Connected repositories stay linked.

### UC-03 — Manage Repositories

**Summary**  Control which GitHub repositories appear in ChangeScope.

**Actors**  Developer, GitHub Platform

**Preconditions**  The developer is signed in and has the necessary GitHub permissions.

**Description**  View, connect or disconnect a repository. ChangeScope verifies access before saving a connection. Disconnecting leaves the GitHub repository intact.

### UC-04 — Index Repository

**Summary**  Build a searchable dependency graph for one revision.

**Actors**  Developer, GitHub Platform (remote only)

**Preconditions**  A local or authorized remote repository and a valid revision are available.

**Description**  Choose a branch or commit. ChangeScope resolves its SHA, scans supported JS/TS backend files and stores a graph with source evidence and unresolved references. No code change is required.

### UC-05 — Explore Dependencies

**Summary**  See what a file or symbol depends on and what uses it.

**Actors**  Developer

**Preconditions**  The developer can access an indexed revision.

**Description**  Select a file or symbol to inspect incoming and outgoing dependencies, source locations and structural metrics in a bounded graph.

### UC-06 — Analyze Code Changes

**Summary**  Find what a change could affect and which tests to run.

**Actors**  Developer, GitHub Platform (remote only)

**Preconditions**  The developer can read the base and head revisions.

**Description**  Compare local commits, remote commits or a manually selected GitHub pull request. ChangeScope classifies symbol changes, assesses impact and ranks tests. The core report remains available if ML or Claude fails.

### UC-07 — Recommend Relevant Tests

**Summary**  Prioritize existing backend test files.

**Actors**  Developer through UC-06

**Preconditions**  UC-06 has identified changes and assessed their impact.

**Description**  ChangeScope maps Jest and Vitest files to affected code and ranks them by dependency distance and evidence. It explains each recommendation and never runs the tests.

### UC-08 — Assess Change Impact

**Summary**  Identify direct and indirect effects of a change.

**Actors**  Developer through UC-06

**Preconditions**  Changed symbols and relevant revision graphs are available.

**Description**  Follow reverse dependencies in the base graph for deletions, the head graph for additions and both for edits. Report affected files, Express endpoints, paths, distances, structural impact, heuristic risk and limitations.

### UC-09 — Predict Defect Risk

**Summary**  Estimate defect risk and explain the main contributing features.

**Actors**  Developer through UC-06

**Preconditions**  A compatible trained model, preprocessing pipeline and change data are available.

**Description**  Combine 25 metrics with GraphCodeBERT embeddings, apply stored PCA and run XGBoost. Report score, class, risk category, model version, status and SHAP contributions with their scale.

### UC-10 — Generate AI Explanations

**Summary**  Explain changes, impact paths and available risk estimates.

**Actors**  Developer through UC-06, Claude API

**Preconditions**  Claude is available and the evidence can be shared securely.

**Description**  ChangeScope sends limited evidence to Claude, validates the response and labels generated interpretations separately from measured findings.

### UC-11 — Suggest Test Scenarios

**Summary**  Propose additional regression checks and explain why they matter.

**Actors**  Developer through UC-06, Claude API

**Preconditions**  Claude is available and enough change evidence can be shared securely.

**Description**  Claude uses affected code, endpoints, risk factors and any existing test recommendations to suggest scenarios and edge cases. This can work even when no matching test file exists.

### UC-12 — Monitor Job Status

**Summary**  Track an indexing or analysis request.

**Actors**  Developer

**Preconditions**  The developer can access a submitted job.

**Description**  Open the job to check its progress and outcome. When processing ends, ChangeScope shows the available result or failure details.

### UC-13 — View Analysis Reports

**Summary**  Review findings for a completed comparison.

**Actors**  Developer

**Preconditions**  The developer has access to a stored report.

**Description**  Inspect changed symbols, impact paths, scores, ranked tests and analysis limits. The dashboard also shows available predictions, AI explanations and suggested scenarios.

### UC-14 — View Analysis History

**Summary**  Find earlier comparisons for a repository.

**Actors**  Developer

**Preconditions**  The developer is signed in and authorized for the repository.

**Description**  Open the repository history and select a past analysis to inspect its saved results for the original revisions.

### UC-15 — Generate JSON Report

**Summary**  Obtain machine-readable results from the CLI.

**Actors**  Developer

**Preconditions**  Valid local comparison revisions are available.

**Description**  Run `changescope analyze --base main --head HEAD --json` to receive structured findings, version information and limitations for that comparison.

### UC-16 — Initialize Local Project

**Summary**  Set up ChangeScope in a local project.

**Actors**  Developer

**Preconditions**  The CLI is installed and the project directory is writable.

**Description**  Run `changescope init` in the project directory. The CLI initializes local configuration and reports the outcome. GitHub sign-in is unnecessary.

### UC-17 — Browse Repository Revisions

**Summary**  Find revisions to index or compare.

**Actors**  Developer, GitHub Platform

**Preconditions**  The developer has access to a connected GitHub repository.

**Description**  Browse branches, commits and pull requests. ChangeScope shows commit identifiers and the base and head revisions of each pull request.

### UC-18 — Explain ML Prediction

**Summary**  Show which features influenced the defect-risk estimate.

**Actors**  Developer through UC-09

**Preconditions**  A prediction, processed features and a compatible SHAP explainer are available.

**Description**  ChangeScope reports how each feature raises or lowers the model output relative to its baseline and identifies the SHAP scale.


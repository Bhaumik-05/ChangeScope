# ChangeScope use cases

[Software requirements specification v2.1](../../SRS00.md)

The Developer uses ChangeScope to explore the dependencies of a MERN application and assess changes to it. Coverage includes React, Node.js, Express, MongoDB access, HTML and CSS. GitHub Platform supplies authentication and remote repository data. Gemini API provides explanations and test scenario suggestions. Model training and evaluation run offline, outside this application boundary.

![ChangeScope application use case diagram with 18 use cases and three actors](ChangeScope-UML-Use-Case.png)

Diagram source: [ChangeScope-UML-Use-Case.svg](ChangeScope-UML-Use-Case.svg). Edit the SVG, then export the PNG from it.

## Relationships

| Source | Relationship | Target | Purpose or condition |
| --- | --- | --- | --- |
| UC-06 | «include» | UC-08 | Assess change impact. |
| UC-06 | «include» | UC-07 | Rank existing tests, allowing an empty result. |
| UC-09 | «include» | UC-18 | Explain the prediction using SHAP. |
| UC-09 | «extend» | UC-06 | Estimate defect risk when the change category is eligible and a compatible model is available. |
| UC-10 | «extend» | UC-06 | Explain findings when Gemini is permitted and available. |
| UC-11 | «extend» | UC-06 | Suggest scenarios when Gemini is permitted and available. |

## Use case descriptions

### UC-01 — Sign In with GitHub

**Summary**  Start a secure ChangeScope session.

**Actors**  Developer, GitHub Platform

**Requirements**  FR-01

**Preconditions**  A GitHub account is available.

**Description**  Authorize ChangeScope through GitHub. ChangeScope verifies the response and opens the dashboard.

### UC-02 — Sign Out

**Summary**  End the current ChangeScope session.

**Actors**  Developer

**Requirements**  FR-01

**Preconditions**  An active session exists.

**Description**  ChangeScope invalidates the session and clears its credentials. Connected repositories stay linked.

### UC-03 — Manage Repositories

**Summary**  Control which GitHub repositories appear in ChangeScope.

**Actors**  Developer, GitHub Platform

**Requirements**  FR-02, FR-04

**Preconditions**  The developer is signed in and has the necessary GitHub permissions.

**Description**  View, connect or disconnect a repository. ChangeScope verifies access before saving a connection. Disconnecting leaves the GitHub repository intact.

### UC-04 — Index Repository

**Summary**  Build a dependency graph across all supported layers for one revision.

**Actors**  Developer, GitHub Platform (remote only)

**Requirements**  FR-04 (hosted), FR-05, FR-06, FR-09 to FR-16, FR-33, FR-34

**Preconditions**  A local or authorized remote repository and a valid revision are available. The repository may contain only part of a MERN stack.

**Description**  Choose a branch or commit. ChangeScope resolves its SHA and parses the `.js`, `.ts`, `.jsx`, `.tsx`, `.html` and `.css` files without running them. It links components, routes, data access and styles in a revision graph. Each link is resolved or inferred and keeps its source evidence; unresolved references are reported separately. A file that fails to parse is reported while the others continue. No pull request or code change is required.

### UC-05 — Explore Dependencies

**Summary**  See what a file or symbol depends on and what uses it.

**Actors**  Developer

**Requirements**  FR-04, FR-06, FR-17, FR-35

**Preconditions**  The developer is signed in and can access an indexed revision.

**Description**  Select a file or symbol, such as a component, hook, route, model or style rule. Inspect its incoming and outgoing links, source locations and structural metrics in a bounded graph. Filter the graph by application layer and see whether each link is resolved, inferred or unresolved.

### UC-06 — Analyze Code Changes

**Summary**  Find what a change could affect and which tests to run.

**Actors**  Developer, GitHub Platform (remote only)

**Requirements**  FR-04 (hosted), FR-05 to FR-08, FR-18, FR-19, FR-33, FR-34, FR-35

**Preconditions**  The developer can read the base and head revisions.

**Description**  Compare local commits, remote commits or a manually selected GitHub pull request. ChangeScope classifies code, interface, markup, styling and data-access changes, assesses impact and ranks tests. It keeps a file-level change when no finer match is possible. The deterministic report remains available if ML or Gemini is disabled, unavailable or rate-limited, and shows the status of each. Local comparisons work offline.

### UC-07 — Recommend Relevant Tests

**Summary**  Prioritize existing frontend and backend test files.

**Actors**  Developer through UC-06

**Requirements**  FR-23, FR-24, FR-25

**Preconditions**  UC-06 has identified changes and assessed their impact.

**Description**  ChangeScope maps Jest and Vitest files to affected React, shared and server code. It ranks direct links and shorter paths first and prefers resolved evidence at equal distance. Each recommended file exists in the head revision and appears once with a reason. If nothing matches, the list is empty with an explanation. ChangeScope never runs the tests.

### UC-08 — Assess Change Impact

**Summary**  Identify direct and indirect effects of a change.

**Actors**  Developer through UC-06

**Requirements**  FR-20, FR-21, FR-22

**Preconditions**  Changed entities and relevant revision graphs are available.

**Description**  Follow reverse dependencies in the base graph for deletions, the head graph for additions and both for modifications. Paths never cross between revisions. Report affected files, components, routes, handlers and data-access entities by layer, with paths, distances, structural impact and heuristic risk. A path containing an inferred link is marked inferred. Unresolved links are not followed and appear as limitations.

### UC-09 — Predict Defect Risk

**Summary**  Estimate defect risk for an eligible change.

**Actors**  Developer through UC-06

**Requirements**  FR-08, FR-27, FR-29

**Preconditions**  The model has been evaluated for this change category. A compatible model, preprocessing pipeline and change data are available.

**Description**  Combine 25 metrics with GraphCodeBERT embeddings of the JS, TS, JSX or TSX changes, apply the stored PCA and run XGBoost. Report the score, class, risk category and model version.

**Alternate outcomes**  HTML/CSS-only changes and unvalidated categories return `UNSUPPORTED`. Failed inference returns `UNAVAILABLE`. Neither returns a score, and structural and heuristic results are kept.

### UC-10 — Generate AI Explanations

**Summary**  Explain changes, impact paths and available risk estimates.

**Actors**  Developer through UC-06, Gemini API

**Requirements**  FR-31

**Preconditions**  Gemini is enabled, within its free quota and permitted for the repository. It is off by default for private repositories, which need explicit authorization.

**Description**  ChangeScope sends sanitized evidence to Gemini in one bounded request shared with UC-11. Source code, raw diffs, secrets and personal data are never sent. ChangeScope validates the response and its evidence references, then labels the summary as AI-generated. The summary never changes measured results.

**Alternate outcomes**  The report shows a disabled, quota-limited or unavailable status. References to unknown evidence are discarded. ChangeScope never switches to paid inference automatically.

### UC-11 — Suggest Test Scenarios

**Summary**  Propose additional regression checks and explain why they matter.

**Actors**  Developer through UC-06, Gemini API

**Requirements**  FR-32

**Preconditions**  The conditions for UC-10 are met.

**Description**  Gemini uses the approved evidence, existing test references and impacts without mapped tests to suggest scenarios, expected behavior and edge cases. Suggestions can cover React components, shared modules, routes, data access, HTML or CSS. They carry an AI label and evidence IDs and stay separate from the UC-07 ranking. ChangeScope does not generate or run test scripts.

**Alternate outcomes**  Suggestions are marked unavailable. The existing test ranking remains accessible.

### UC-12 — Monitor Job Status

**Summary**  Track an indexing or analysis request.

**Actors**  Developer

**Requirements**  FR-04, FR-34, FR-35

**Preconditions**  The developer is signed in and can access a submitted job.

**Description**  Open the job to check its progress and outcome. When processing ends, ChangeScope shows the available result or failure details.

### UC-13 — View Analysis Reports

**Summary**  Review findings for a completed comparison.

**Actors**  Developer

**Requirements**  FR-04, FR-21, FR-34, FR-35

**Preconditions**  The developer is signed in and has access to a stored report.

**Description**  Inspect changed entities, impact paths, confidence markers, ranked tests and analysis limits. The dashboard separates structural impact, heuristic risk and ML results, and keeps existing tests apart from AI suggestions. A missing ML or AI result appears as a status, never as a zero score.

### UC-14 — View Analysis History

**Summary**  Find earlier comparisons for a repository.

**Actors**  Developer

**Requirements**  FR-04, FR-35

**Preconditions**  The developer is signed in and authorized for the repository.

**Description**  Open the repository history and select a past analysis to inspect its saved results for the original revisions.

### UC-15 — Generate JSON Report

**Summary**  Obtain machine-readable results from the CLI.

**Actors**  Developer

**Requirements**  FR-33

**Preconditions**  Valid local comparison revisions are available.

**Description**  Run `changescope analyze --base main --head HEAD --json` to receive structured findings, version information and limitations for that comparison.

### UC-16 — Initialize Local Project

**Summary**  Set up ChangeScope in a local project.

**Actors**  Developer

**Requirements**  FR-33

**Preconditions**  The CLI is installed and the project directory is writable.

**Description**  Run `changescope init` in the project directory. The CLI initializes local configuration and reports the outcome. GitHub sign-in is unnecessary.

### UC-17 — Browse Repository Revisions

**Summary**  Find revisions to index or compare.

**Actors**  Developer, GitHub Platform

**Requirements**  FR-03, FR-04

**Preconditions**  The developer is signed in and has access to a connected GitHub repository.

**Description**  Browse branches, commits and pull requests. ChangeScope shows commit identifiers and the base and head revisions of each pull request.

### UC-18 — Explain ML Prediction

**Summary**  Show which features influenced the defect-risk estimate.

**Actors**  Developer through UC-09

**Requirements**  FR-30 (SHAP contributions)

**Preconditions**  A successful prediction, processed features and a compatible SHAP explainer are available.

**Description**  ChangeScope reports how each feature raises or lowers the model output relative to its baseline and identifies the SHAP scale.

## Requirements outside the diagram

FR-26, FR-28, the training part of FR-27 and the model comparison in FR-30 are offline development work, so they have no use case here. All other functional requirements map to at least one use case above.

## Open questions

- How does a developer authorize Gemini for a private repository? NFR-02 requires explicit authorization, but the SRS defines no screen, endpoint or command for it.
- Can the CLI request ML predictions or Gemini output? The SRS guarantees offline deterministic analysis and keeps the intelligence endpoints private, but does not say whether the CLI can reach them through the hosted API.

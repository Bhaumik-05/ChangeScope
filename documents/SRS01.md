# ChangeScope — Software Requirements Specification

**Version 3.0** · 22 December 2026 · Full-stack MERN analysis · 35 functional and 10 non-functional requirements · 9 modules

Supersedes version 2.1 ([SRS00.md](SRS00.md)). Requirement IDs are unchanged. Section 9 lists every change and its reason.

ChangeScope lets a developer explore a single Git revision or compare two revisions of a MERN application. It traces potential effects through React components, Node.js modules, Express routes and MongoDB data access. It recommends existing tests and reports the evidence behind each result.

**Example** — If a developer changes a Mongoose schema, ChangeScope can trace the affected model, its Express handler, a matching HTTP client and the React component that uses that client. The report shows each step and flags any inferred link. For a CSS change, the report identifies components and pages that reference the changed selector.

### Scope of analysis

| Target | Files or patterns | What the first release can establish |
| --- | --- | --- |
| Node.js and shared modules | `.js`, `.ts` | Declarations, imports, exports, calls, references, inheritance and shared types. |
| React | `.jsx`, `.tsx` and supported JS/TS modules | Component definitions, JSX rendering, custom hook calls and static references to styles or API clients. |
| Express | Route, router and middleware registrations | HTTP method, composed route path, middleware and handler. |
| MongoDB | Mongoose declarations and native driver calls in JS/TS | Schema, model and literal collection references, plus recognizable reads and writes. |
| HTML | `.html` | Local script and stylesheet links, literal IDs and classes, and document-level changes. |
| CSS | `.css` | Local imports, rules and simple class or ID selectors with evidence of use. |

**Product boundary.** MERN describes the repositories under analysis. ChangeScope keeps PostgreSQL and Drizzle for application data, Neo4j for revision graphs, Redis for sessions and the job queue, Fastify and BullMQ for orchestration, React for the dashboard and Python/FastAPI for ML and Gemini. A local index or comparison can run in memory without these hosted services.

The first release targets a single repository, including monorepos. It supports partial stacks. Missing layers shall not prevent analysis of the files present. The requirements follow an IEEE 830 and ISO/IEC/IEEE 29148-inspired structure.

### Definitions

| Term | Meaning |
| --- | --- |
| Entity | A named, source-located part of the analyzed project: a file, function, class, component, hook, route, schema, model, collection, style rule or selector. |
| Callable | An executable function or method, counted once even if it is also a React component. |
| Base and head | The two revisions compared. The effective base is the merge base of the requested base and head. |
| Resolved | A link proved by a static binding. |
| Inferred | A link found by a matching rule, such as an HTTP path match, without a static binding. |
| Unresolved | A reference that may point into the project but has no single proven target. |
| External | A reference to a library, the runtime or the browser. It is counted, not listed as unresolved. |
| Eligible edge | An edge that impact analysis may follow (§3.3). |
| Change category | `SERVER`, `CLIENT`, `MIXED` or `UNSUPPORTED`, decided by the rule in §4.2. |
| SZZ | A method that traces the lines changed by a bug fix back to the commits that introduced them. |

### Users and operating environment

- **Developer.** Knows Git and JavaScript or TypeScript. Uses the dashboard, or the CLI for local work.
- **Maintainer of ChangeScope.** Operates the hosted services and trains and publishes models.
- **Engine and CLI.** Run on Node.js 22 or later on Windows, macOS and Linux, with Git installed. They need no network connection or database.
- **Hosted application.** Runs an API process, a worker process and one private Python service, with PostgreSQL, Redis and Neo4j Community Edition.
- **Dashboard.** Supports the current versions of Chrome, Edge and Firefox on desktop screens.

## 1. Functional Requirements

| Priority | Meaning |
| --- | --- |
| P0 | Essential for the core analysis engine and ML development. |
| P1 | Required for the integrated final product and demonstration. |

### M01 — Authentication and Repository Management

**Description** — This module manages user authentication, session management, GitHub repository authorization and access control for repository data and analysis reports.

**Technology** — Better Auth, GitHub OAuth, GitHub App, PostgreSQL, Drizzle ORM.

#### FR-01 — User Authentication and Session Management

**Priority** — P1

The system shall authenticate users through GitHub OAuth and maintain secure authenticated sessions.

- **Input** — GitHub authentication request, OAuth authorization code and state parameter.
- **Processing** — Initiate GitHub OAuth authentication, validate the authorization response, retrieve the user's GitHub identity, create or retrieve the corresponding user account and establish a secure session using Better Auth. Use one GitHub App for sign-in and repository access. Keep sessions in Redis with an expiry, and encrypt stored provider tokens.
- **Output** — Authenticated user profile, session information and authentication status.

#### FR-02 — GitHub Repository Management

**Priority** — P1

The system shall allow authenticated users to connect, view and disconnect authorized GitHub repositories.

- **Input** — Authenticated user session, GitHub App installation identifier and selected repository identifier.
- **Processing** — Retrieve accessible repositories through the GitHub API, verify repository authorization and store the selected repository metadata in PostgreSQL. On disconnection, cancel queued jobs and delete the local clone, graphs, jobs and reports of that repository. Leave the GitHub repository unchanged.
- **Output** — Connected repository information, repository list or repository disconnection status.

#### FR-03 — Repository Revision and Pull Request Retrieval

**Priority** — P1

The system shall retrieve branches, commits and pull requests associated with an authorized repository.

- **Input** — Repository identifier, selected branch and optional pagination parameters.
- **Processing** — Retrieve repository revision information through the GitHub API, normalize the response and associate available revisions with their commit identifiers.
- **Output** — Branch list, commit history and pull request information containing base and head revisions.

#### FR-04 — Repository and Report Access Control

**Priority** — P1

The system shall restrict access to repository information, analysis jobs and reports to authorized users.

- **Input** — User session, requested resource identifier and requested operation.
- **Processing** — Validate the user session, verify repository authorization and determine whether the requested operation is permitted. Check GitHub access again when a job is created. For other requests, reuse an access result for at most 10 minutes. If GitHub cannot be reached and no valid result exists, refuse access.
- **Output** — Authorized resource response or an authentication/authorization error. A resource that belongs to another user is reported as not found.

### M02 — Git Ingestion

**Description** — This module retrieves repository source code, identifies project structure, extracts revision differences and collects historical Git information required by the analysis engine and ML pipeline.

**Technology** — TypeScript on Node.js, using the native Git command. M02–M06 form one analysis engine that can be run and tested without the hosted application.

#### FR-05 — Repository Retrieval and Revision Resolution

**Priority** — P0

The system shall retrieve local or authorized remote Git repositories and resolve selected revisions into immutable commit SHAs.

- **Input** — Local repository path or authorized remote repository URL, Git credentials where required and selected revision references.
- **Processing** — Validate the Git repository, clone or access repository contents and resolve branch names, tags or commit references using Git commands. Use a bare clone with full history for remote repositories, and never check out files. Fetch a pull request from a fork through its pull request reference. Reject an invalid revision with a clear error.
- **Output** — Validated repository reference, local processing location and resolved commit SHAs.

#### FR-06 — Repository Structure Discovery

**Priority** — P0

The system shall discover all six supported file types and identify client, server, shared and test code where evidence permits.

- **Input** — Repository reference and selected commit SHA.
- **Processing** — Enumerate tracked files. Inspect package manifests, workspace and compiler settings as data. Use imports and framework registrations to identify roles. A directory name alone is insufficient. Exclude generated builds and vendored dependencies from parsing. Record each skipped file with its reason, including oversized files, symbolic links and submodules. Use the role `unclassified` when evidence is missing.
- **Output** — File tree with paths, package boundaries, file types, roles and reasons for skipped or unclassified files.

#### FR-07 — Source Snapshot and Git Difference Extraction

**Priority** — P0

The system shall extract source-code snapshots and identify differences between selected base and head revisions.

- **Input** — Repository reference, requested base revision and head revision.
- **Processing** — Calculate the merge base of the two revisions and use it as the effective base. Retrieve source contents from both revisions, execute Git difference operations and classify files as added, modified, deleted or renamed. Detect renames at 50% similarity. Extract line-level changes and source contents. Report changes to package manifests and compiler settings as a limitation, because their effect on code is not analyzed.
- **Output** — Requested and effective base SHAs, base snapshot, head snapshot, changed-file collection, line-level differences and any limitations.

#### FR-08 — Historical Git Metrics Extraction

**Priority** — P0

The system shall extract historical repository statistics required for ML feature generation.

- **Input** — Repository reference, analysis revision, changed-file collection and historical observation window.
- **Processing** — Analyze Git history available before the analyzed change to calculate previous changes, recent churn, file age and contributor statistics. Use a churn window of 90 days ending just before the change. Never read information that is newer than the change.
- **Output** — Historical metrics associated with the analyzed code change.

### M03 — Syntax and Semantic Analysis

**Description** — M03 converts each file into source-located entities and connects them within and across application layers.

**Technology** — Tree-sitter grammars for JavaScript, TypeScript, TSX, HTML and CSS, run through `web-tree-sitter`. The TypeScript 6 Compiler API resolves code references within each supported project configuration. TypeScript 7 does not provide this API.

| File | Tree-sitter grammar | Additional processing |
| --- | --- | --- |
| `.js`, `.jsx` | JavaScript, including JSX syntax | Resolve module bindings, calls, JSX tags and hook references. |
| `.ts` | TypeScript | Resolve value and type references. |
| `.tsx` | TSX | Resolve typed component references and JSX tags. |
| `.html` | HTML | Extract local resource paths and literal attributes. |
| `.css` | CSS | Extract imports, selectors and changes to rule bodies. |

#### FR-09 — Source Code Syntax Parsing

**Priority** — P0

The system shall parse each supported source file with the grammar specified above.

- **Input** — File path, source content, package and revision.
- **Processing** — Select the grammar, parse the file without executing it and record error locations. Continue processing other files when parsing fails.
- **Output** — Per-file syntax tree or failure diagnostic, grammar identifier and source metadata.

#### FR-10 — Entity and Structural Metric Extraction

**Priority** — P0

The system shall normalize code, markup and style entities into a common representation.

- **Input** — Syntax trees and revision metadata.
- **Processing** — Extract files, functions, classes, methods, variables, interfaces, types, imports, exports, React components and hooks. Extract HTML references, CSS rules and selectors. Store declaration ranges, signatures where applicable and content hashes. Calculate cyclomatic complexity only for executable functions and methods. Calculate the content hash from syntax tokens, without comments and whitespace. Name an inline route handler after its route. Attribute each call to the nearest enclosing named callable, or to the file when there is none.
- **Output** — Typed entities and references with revision, package, file, source range and applicable structural metrics.

#### FR-11 — Module, React and Asset Dependencies

**Priority** — P0

The system shall resolve dependencies across JavaScript, TypeScript, JSX, TSX, HTML and CSS where static evidence permits.

- **Input** — Normalized entities, source snapshots and compiler configuration.
- **Processing** — Resolve ES modules, static CommonJS imports, aliases, calls, type references and inheritance. Resolve JSX components through their bindings and track custom hook use. Resolve local HTML scripts, stylesheet links, CSS imports and direct CSS module references. Match literal class or ID uses only within a linked or imported stylesheet context. Record inheritance as a reference with the rule `extends` or `implements`, and a CSS import as an import.
- **Output** — Typed file and symbol relationships with evidence. Report ambiguous selectors, computed class names and unresolved bindings separately.

#### FR-12 — Express Routes, HTTP Clients and MongoDB Access

**Priority** — P0

The system shall trace statically recognizable requests from React through Express to MongoDB access in the same repository.

- **Input** — Source entities, resolved references, literal HTTP calls, route registrations and database access expressions.
- **Processing** — Compose Express router prefixes, nested mounts and `route()` chains, and identify methods, middleware and handlers. Match fetch and Axios calls, including clients made with `axios.create`, using the method, normalized path and service context. Follow constants and template strings when their values are static. Preserve path parameters. Trace Mongoose schema, model and query references and native driver collection calls from their enclosing functions. Apply §3.3 when a match is uncertain. Report requests made through RTK Query or another unsupported client as a limitation.
- **Output** — Endpoint, schema, model and collection entities, typed relationships, read/write classifications and unresolved candidates with source locations.

#### FR-13 — Dependency Evidence and Resolution Status

**Priority** — P0

The system shall retain evidence for each dependency and separately report unresolved references.

- **Input** — Candidate relationships, source expressions, locations and resolver diagnostics.
- **Processing** — Classify each candidate as resolved, inferred, unresolved or external. Record the matching rule and the evidence on both sides of a cross-layer match. Retain ambiguity details without selecting an arbitrary target. Count external references without listing them as unresolved.
- **Output** — Source-located edges, diagnostics and resolution status for each attempted match.

### M04 — Dependency Graph and Repository Explorer

**Description** — This module constructs, stores and retrieves revision-specific dependency graphs and enables repository exploration independently of code changes.

**Technology** — In-memory graph algorithms in the engine, Neo4j for hosted graphs and React Flow. Impact analysis always runs in memory.

#### FR-14 — Unified Dependency Graph Construction

**Priority** — P0

The system shall construct one directed, typed graph per repository revision across all supported layers.

- **Input** — Normalized entities, module boundaries and dependency evidence.
- **Processing** — Create file, package, symbol, component, hook, route, data-access and style nodes as applicable. Give each entity a key that is stable across revisions (package, path, kind and qualified name) and an ID that adds the commit SHA. Use the edge directions in §3.3. Index incoming and outgoing edges separately.
- **Output** — Nodes, edges and evidence records that can be queried by revision, file, layer or entity.

#### FR-15 — Revision-Specific Graph Management

**Priority** — P0

The system shall maintain revision-specific dependency graphs using in-memory processing and Neo4j persistence.

- **Input** — Repository identifier, revision identifier and constructed dependency graph.
- **Processing** — Associate graph entities with the corresponding repository and revision. Maintain in-memory adjacency structures for local analysis and persist hosted repository indexes in Neo4j. Make a persisted graph visible only after it is complete. Apply the retention rule in NFR-09.
- **Output** — Revision-specific graph reference, persisted graph entities and in-memory graph representation.

#### FR-16 — Independent Repository Indexing

**Priority** — P0

The system shall support repository indexing and exploration without requiring a pull request or code change.

- **Input** — Repository identifier and selected branch or commit SHA.
- **Processing** — Retrieve the selected repository snapshot, discover source files, perform syntax and semantic analysis, construct the dependency graph and store the indexing result.
- **Output** — Indexed repository structure, dependency graph and indexing status.

#### FR-17 — Dependency Graph Exploration

**Priority** — P1

The system shall provide file-level and symbol-level graph exploration with dependency information and structural metrics.

- **Input** — Repository identifier, revision identifier, selected graph entity and requested graph view.
- **Processing** — Retrieve a bounded subgraph for the selected revision. Show incoming and outgoing links, structural metrics, application layers, source ranges and the resolution status of each link.
- **Output** — Interactive dependency graph data, entity metadata, dependency lists and structural metrics.

### M05 — Change Detection and Impact Analysis

**Description** — This module identifies changes between repository revisions and determines their potential propagation through the dependency graph.

**Algorithms** — Multi-source BFS, DFS, symbol matching and content hashing.

#### FR-18 — Symbol, Markup and Style Change Detection

**Priority** — P0

The system shall identify added, modified and deleted code entities, HTML resources and CSS rules.

- **Input** — Base and head indexes, file status, rename information and diff ranges.
- **Processing** — Match entities by key after applying file renames. Compare content hashes and ranges. Detect changes to JSX, HTML attributes, styles, routes and schemas. Report a renamed file at file level and match its entities across the rename. Do not report an edit that affects only comments or formatting as an entity change. Mark the file itself as changed for an edit outside any named entity, or when a finer match cannot be established.
- **Output** — Changed entities with old and new revision references and any file-level fallback reasons.

#### FR-19 — Structural Change Classification

**Priority** — P0

The system shall classify code, interface, markup, styling and data-access changes and retain their source evidence.

- **Input** — Matched entities, declarations, references and source snapshots.
- **Processing** — Compare signatures, bodies, imports, exports, component use, route definitions, model fields, resource links and CSS declarations. Preserve before/after ranges and snippets locally for supported processing.
- **Output** — Change kinds, applicable complexity differences and paired source evidence. Added or removed entities have one absent side.

#### FR-20 — Direct and Transitive Impact Detection

**Priority** — P0

The system shall identify direct and transitive dependents across eligible edges in each relevant revision.

- **Input** — Changed entities, the base and head graphs and traversal limits.
- **Processing** — Run reverse multi-source BFS separately on each graph, following only the eligible edges in §3.3. Seed deletions in base, additions in head and modifications in both. Track visited nodes and shortest paths per revision. Combine results only after traversal. Mark any path containing an inferred edge as inferred. Exclude unresolved candidates from traversal. Stop at the limits in §5.1 and flag the truncation.
- **Output** — Distinct direct and transitive dependents, revision-specific distances and any truncation or uncertainty flags.

#### FR-21 — Impact Evidence and Affected Resources

**Priority** — P0

The system shall show which files, components, routes, handlers and data-access entities may be affected, with an evidence path for each reported impact.

- **Input** — Traversal results, source locations and revision identities.
- **Processing** — Reconstruct a representative shortest path within its source revision. Show the triggering change, edge types, source locations and confidence. Report direct impacts at distance one and indirect impacts at greater distances. When several shortest paths exist, choose the one with the fewest inferred edges, then the first by entity ID.
- **Output** — Affected resources grouped by layer, impact distances and traceable paths. Unresolved links appear as limitations.

#### FR-22 — Structural Impact and Heuristic Risk Scoring

**Priority** — P0

The system shall calculate deterministic structural impact and heuristic risk scores while reporting analysis limitations.

- **Input** — Changed-entity metrics, affected-entity metrics, dependency depth, graph connectivity and structural change information.
- **Processing** — Apply the scoring rules in §3.6 to quantify structural impact and heuristic risk. Report every contributing factor. Record unresolved dependencies and traversal limits beside the scores without changing the scores.
- **Output** — Structural impact score and heuristic risk score from 0 to 100, contributing factors and analysis limitations.

### M06 — Frontend and Backend Test Recommendation

**Description** — This module recommends existing frontend and backend test files using dependency evidence. It does not execute the tests.

**Supported testing frameworks** — Jest and Vitest.

#### FR-23 — Frontend and Backend Test Discovery

**Priority** — P0

The system shall discover existing Jest and Vitest test files for React, shared code and server modules.

- **Input** — Repository tree, package context and statically readable test configuration.
- **Processing** — Recognize test directories and test or spec filename conventions in JS, TS, JSX and TSX. Classify files using local imports and package context. Read test configuration as data. Report a configuration that would have to be executed as a limitation.
- **Output** — Test-file identifiers, paths and associated packages or layers.

#### FR-24 — Test-to-Source Dependency Mapping

**Priority** — P0

The system shall associate tests with source entities through supported static dependencies.

- **Input** — Test files, resolved imports and the revision graph.
- **Processing** — Trace imports, rendered components, functions and statically matched route references. Link tests to the entities they exercise. Preserve evidence quality and distinguish missing mappings from known test coverage.
- **Output** — Test-to-entity links with source evidence and a list of entities without known tests.

#### FR-25 — Regression Test Recommendation and Ranking

**Priority** — P0

The system shall rank relevant existing test files across the affected layers.

- **Input** — Changed and impacted entities, test mappings, distances and confidence.
- **Processing** — Prioritize direct test links and shorter supported paths. Prefer resolved evidence at equal distance. Use base mappings to explain deleted code, then verify that each recommended test exists in the head revision. Deduplicate and break remaining ties by file path. Report missing evidence for unmapped changes.
- **Output** — Ranked test paths and reasons, or an empty list with an explanation when no match is available.

### M07 — Machine Learning

**Description** — This module estimates defect risk for server, client and mixed changes in MERN projects. Static analysis covers all six file types independently of ML availability.

**Technology** — GraphCodeBERT, XGBoost, PCA, SHAP, PyTorch, Hugging Face Transformers, NumPy, Pandas, scikit-learn, FastAPI.

#### FR-26 — Historical Dataset Generation

**Priority** — P0

The system shall generate a labelled historical dataset of server, client and mixed commits from MERN repositories, using Git history and SZZ-based labelling.

- **Input** — Selected MERN repositories that contain React, Express and MongoDB access, their historical commits and the SZZ labelling configuration.
- **Processing** — Apply the selection and labelling rules in §4.6. Identify candidate bug-fixing commits, trace modified lines to candidate defect-inducing commits using SZZ and collect comparison commits from the same repositories and periods. Record the repository, parent and head SHAs, change category, affected layers, file types and label provenance. Keep future bug-fix evidence out of inference features.
- **Output** — Historical commit dataset containing repository identifiers, commit SHAs, parent SHAs, change categories and inferred binary defect labels, with sample counts and class balance per category.

#### FR-27 — ML Feature and Code Embedding Extraction

**Priority** — P0

The system shall extract consistent numerical features and pretrained GraphCodeBERT embeddings from historical and live code changes.

- **Input** — Git metrics, AST metrics, dependency graph metrics, historical metrics and before/after source-code snippets.
- **Processing** — Compute the 25 features in §4.2 and record the change category. For supported samples, encode the before and after versions of each changed JS, TS, JSX or TSX callable with the same preprocessing, and combine them as defined in §4.3. Keep HTML and CSS out of the encoder. Record unavailable inputs and truncated snippets explicitly.
- **Output** — Versioned features, embedding when applicable and an eligibility status with a reason.

#### FR-28 — ML Model Training and Evaluation

**Priority** — P0

The system shall train and evaluate an XGBoost classifier using numerical software metrics and pretrained code embeddings.

- **Input** — Labelled feature dataset, code embeddings, training configuration and model hyperparameters.
- **Processing** — Partition the dataset chronologically within each repository into 70% training, 15% validation and 15% test samples. Keep one whole repository aside as an additional test. Fit preprocessing and dimensionality reduction on training data only, combine numerical features with reduced embeddings and train the XGBoost classifier. Evaluate server, client and mixed changes separately on unseen samples.
- **Output** — Trained XGBoost model, preprocessing artifacts, feature schema, evaluation results per change category and the list of validated categories.

#### FR-29 — Defect Risk Prediction

**Priority** — P1

The system shall estimate the defect risk associated with an analyzed code change using the trained model and its versioned preprocessing pipeline.

- **Input** — Numerical feature vector, changed-code snippets, feature-schema version and model version.
- **Processing** — Determine the change category (§4.2). If the category is validated for the model (§4.5), check the schema, apply stored transformations and run XGBoost. For HTML/CSS-only changes or a category that is not validated, return UNSUPPORTED without a numeric ML score. If inference fails, return UNAVAILABLE. Preserve structural and heuristic results in both cases.
- **Output** — Prediction status, model version and either an estimated defect-risk score, class and risk category or a reason for withholding the prediction.

#### FR-30 — Model Explainability and Comparative Evaluation

**Priority** — P1

The system shall explain ML predictions using SHAP and compare hybrid classifier performance against a numerical-feature-only baseline.

- **Input** — Trained models, processed feature vectors, prediction results and held-out evaluation dataset.
- **Processing** — Calculate SHAP feature contributions for individual predictions. Add the contributions of all embedding components into one `code_embedding` value. Evaluate numerical-only and hybrid models using consistent dataset partitions and classification metrics.
- **Output** — Prediction-level feature contributions, comparative evaluation metrics and model performance report.

### M08 — AI Explanations

**Description** — Gemini summarizes the current analysis and suggests scenarios. It has no role in discovering dependencies, assigning test ranks, training the classifier or calculating risk scores.

**Technology** — Google Gemini Developer API through the server-side [Google Gen AI Python SDK](https://github.com/googleapis/python-genai) (`google-genai`). Store `GEMINI_API_KEY` in server secrets and select a supported Flash-family model with `GEMINI_MODEL`.

**Student deployment.** Use a project with billing disabled and a model eligible for the available free quota. Verify [pricing](https://ai.google.dev/gemini-api/docs/pricing), [rate limits](https://ai.google.dev/gemini-api/docs/rate-limits) and [data-use terms](https://ai.google.dev/gemini-api/terms) before enabling the integration. If free access is unavailable or exhausted, skip generation. Never switch to paid inference automatically.

#### FR-31 — AI-Generated Analysis Explanation

**Priority** — P1

The system shall use the Gemini API to explain changes and potential impacts using only evidence in the current report.

- **Input** — Permitted, sanitized change categories, opaque entity IDs, evidence paths, impact metrics, limitations and available ML results or SHAP contributions.
- **Processing** — Apply NFR-02 before any request. Send one bounded request for the summary and FR-32 suggestions. Validate the response schema and evidence identifiers. Discard unsupported references. Omit ML interpretation when no prediction exists. Never change measured results based on generated text. Accept only reports of public repositories. Replace names with opaque IDs before the request and restore them only in the dashboard.
- **Output** — A labelled AI summary with evidence references and optional risk explanation, or a disabled, quota-limited or unavailable status. Reports of private repositories always show the disabled status.

#### FR-32 — AI-Generated Regression Test Suggestions

**Priority** — P1

The system shall suggest scenarios for affected React components, shared modules, routes, data access, HTML or CSS using Gemini.

- **Input** — The approved FR-31 evidence, existing test references and unmapped impacts.
- **Processing** — Request scenarios tied to affected entities, including expected behavior and edge cases. Validate references. Keep suggestions separate from test files discovered by M06. Do not generate or execute test scripts.
- **Output** — AI-labelled scenarios with rationale and evidence IDs, or a clearly marked unavailable state. Existing test rankings remain accessible.

### M09 — Application Interface and Orchestration

**Description** — This module exposes the core analysis functionality through a command-line interface, REST API and web dashboard while coordinating asynchronous analysis jobs and report persistence.

**Technology** — Commander.js, Fastify, Redis, BullMQ, PostgreSQL, Drizzle, React, TypeScript, Vite, Tailwind CSS, React Flow.

#### FR-33 — Command-Line Interface

**Priority** — P0

The system shall provide a CLI for repository indexing, local change analysis and structured JSON report generation.

- **Input** — CLI command, local repository path, selected revisions and output-format parameters.
- **Processing** — Validate command arguments, invoke the corresponding core engine pipeline and format the returned repository index or analysis result. Work without a network connection or hosted service. State in the report that ML and Gemini results are not part of the CLI. Return the exit codes in §2.2.
- **Output** — Terminal analysis summary, structured JSON report and command execution status.

#### FR-34 — Asynchronous Analysis and Report Management

**Priority** — P1

The system shall provide asynchronous repository indexing and change analysis through the REST API, including job-status tracking and report persistence.

- **Input** — Authorized API request, repository identifier, selected revision or base/head revisions and requested analysis type.
- **Processing** — Validate the request, create an analysis job and enqueue it using BullMQ. Execute the appropriate core engine pipeline through a worker, invoke intelligence services where applicable, combine results and persist the final report. Save the deterministic report before requesting ML or Gemini results. Return the existing job when the same repository, revisions and engine version are already queued, running or completed. Retry temporary failures at most three times without creating a second report.
- **Output** — Job identifier, execution status, progress information and persisted analysis report. A failed job reports an error code and a message.

#### FR-35 — Interactive Analysis Dashboard

**Priority** — P1

The system shall provide a web dashboard for repository exploration, manual pull request analysis, impact visualization, test recommendations, risk predictions and analysis history.

- **Input** — Authenticated user session, repository selection, revision selection, analysis identifier and user interaction parameters.
- **Processing** — Retrieve repository and analysis information through authorized REST APIs, submit indexing or analysis requests, monitor job status and render layer-filtered graphs, change paths and confidence markers. Separate existing tests from AI suggestions and distinguish structural impact, heuristic risk and optional ML results. Link source evidence to the lines on GitHub instead of storing source text.
- **Output** — Interactive repository explorer, dependency and impact graphs, analysis reports, recommended tests, risk information, AI explanations and analysis history.

## 2. External Interface Requirements

### 2.1 REST API Interface

The system shall expose RESTful endpoints for authentication, repository management, repository exploration and change analysis.

**Base URL** — `/api/v1`

#### Authentication endpoints

Better Auth endpoints use the separate `/api/auth` base path.

| **Method** | **Endpoint** | **Associated FR** |
| ---------- | ------------------------- | ----------------- |
| POST | /api/auth/sign-in/social | FR-01 |
| GET | /api/auth/callback/github | FR-01 |
| GET | /api/auth/get-session | FR-01, FR-04 |
| POST | /api/auth/sign-out | FR-01 |

#### Repository and GitHub endpoints

| **Method** | **Endpoint** | **Description** | **FR** |
| ---------- | -------------------------------------- | ----------------------------- | ------ |
| GET | /repositories | List connected repositories | FR-02 |
| POST | /repositories | Connect repository | FR-02 |
| GET | /repositories/:id | Retrieve repository details | FR-02 |
| DELETE | /repositories/:id | Disconnect repository | FR-02 |
| GET | /repositories/:id/branches | Retrieve branches | FR-03 |
| GET | /repositories/:id/commits | Retrieve commits | FR-03 |
| GET | /repositories/:id/pulls | Retrieve pull requests | FR-03 |
| GET | /github/installations | List authorized installations | FR-02 |
| GET | /github/installations/:id/repositories | List accessible repositories | FR-02 |

#### Repository exploration endpoints

| **Method** | **Endpoint** | **Description** | **FR** |
| ---------- | ----------------------------------- | ----------------------------- | ------------ |
| POST | /repositories/:id/index | Initiate repository indexing | FR-16, FR-34 |
| GET | /repositories/:id/tree | Retrieve repository structure | FR-06, FR-17 |
| GET | /repositories/:id/graph?revision=:sha | Retrieve dependency graph; `revision` is optional and defaults to the latest index | FR-17 |
| GET | /repositories/:id/symbols | Retrieve indexed symbols | FR-17 |
| GET | /repositories/:id/symbols/:symbolId | Retrieve symbol dependencies | FR-17 |

#### Analysis endpoints

| **Method** | **Endpoint** | **Description** | **FR** |
| ---------- | -------------------------- | --------------------------------- | ------------ |
| POST | /repositories/:id/analyses | Initiate change analysis | FR-34 |
| GET | /repositories/:id/analyses | Retrieve analysis history | FR-35 |
| GET | /jobs/:jobId | Retrieve job status | FR-34 |
| GET | /analyses/:id | Retrieve complete analysis report | FR-34, FR-35 |
| GET | /analyses/:id/graph | Retrieve impact subgraph | FR-21, FR-35 |

#### Internal intelligence endpoints

| **Method** | **Endpoint** | **Description** | **FR** |
| ---------- | ------------------------------- | ------------------------------------------------- | ------------ |
| POST | /internal/ml/predict | Generate ML prediction and SHAP contributions | FR-29, FR-30 |
| POST | /internal/explanations/generate | Generate Gemini explanations and suggested scenarios | FR-31, FR-32 |
| GET | /health | Retrieve intelligence service health | Operational |

The intelligence endpoints shall remain private and accessible only to authorized internal application services. The browser and CLI shall never receive the Gemini API key.

**Response conventions.** Graph responses identify the revision, entity kind, layer, source range and resolution status. A graph request may filter by layer. Analysis reports separate changed entities, potential impacts, evidence paths, existing test files, heuristic scores, ML status, AI status, suggested scenarios and limitations. An unavailable AI or ML result shall never appear as a zero score or a successful prediction.

**Error responses.** Every error response contains `code`, `message`, `requestId` and optional `details`.

| Status | Used when |
| --- | --- |
| 400 | The request or a revision name is invalid. |
| 401 | There is no valid session. |
| 404 | The resource does not exist or belongs to another user. |
| 409 | The repository is not in a state that allows the request, such as no completed index. |
| 413 | The repository exceeds a limit in §5.1. |
| 429 | Too many requests. |
| 502, 503 | GitHub or an internal service is unavailable. |

### 2.2 Command-Line Interface

| **Command** | **Description** | **Associated FR** |
| -------------------------------------------------- | ------------------------------------------ | ----------------- |
| changescope init | Initialize local project configuration | FR-33 |
| changescope index --ref HEAD | Index a selected repository revision | FR-16, FR-33 |
| changescope analyze --base main --head HEAD | Analyze differences between revisions | FR-18–FR-25 |
| changescope analyze --base main --head HEAD --json | Generate a structured JSON analysis report | FR-33 |

Exit codes: 0 for success, 1 for a failed analysis and 2 for invalid arguments.

## 3. Processing Pipelines

### 3.1 Repository Indexing

**Requirements** FR-05, FR-06 and FR-09–FR-17.

A single branch or commit is sufficient. The indexer reads committed source without checking out or executing the target project.

```mermaid
flowchart TD
    A["Resolve revision to SHA"] --> B["Discover files and packages"]
    B --> C["JS, TS, JSX and TSX"]
    B --> D["HTML and CSS"]
    C --> E["Parse code and resolve declarations and calls"]
    D --> F["Parse markup and styles and resolve references"]
    E --> G["Link components, routes and data access"]
    G --> H["Build typed revision graph"]
    F --> H
    E --> F
    H --> I["In-memory index for local use"]
    H --> J["Neo4j index for the hosted explorer"]
```

### 3.2 Change Analysis

**Requirements** FR-07, FR-08 and FR-18–FR-32.

```mermaid
flowchart TD
    A["Base index"] --> C["Compare entities and Git diff"]
    B["Head index"] --> C
    C --> D["Find dependents per revision"]
    D --> E["Rank existing tests"]
    D --> F["Calculate structural and heuristic scores"]
    D --> G["Check ML eligibility"]
    H["Historical metrics and code changes"] --> G
    E --> I["Assemble evidence and limitations"]
    F --> I
    G -->|"Prediction or status"| I
    I --> J{"Gemini permitted and available?"}
    J -->|"Yes"| K["Validate summary and scenarios"]
    J -->|"No"| L["Return report with AI status"]
    K --> L
```

### 3.3 Dependency Rules

A dependency points from the consumer to what it uses. Impact analysis follows eligible edges in reverse. A relationship records its source range, rule, target and revision. File containment provides navigation only. Test mappings feed recommendations separately.

| Relationship | Direction and evidence |
| --- | --- |
| `IMPORTS`, `CALLS`, `REFERENCES` | Module → imported module for `IMPORTS`. Module or symbol → resolved declaration for `CALLS` and `REFERENCES`. Inheritance is a reference with rule `extends` or `implements`. A class component also references each of its own methods, and any other class its own constructor, with rule `member`. |
| `RENDERS`, `USES_HOOK` | React component → bound JSX component or custom hook. |
| `LOADS_SCRIPT`, `LOADS_STYLE`, `USES_STYLE` | Document or component → local asset or selector. A direct binding can be resolved. A unique literal class match is inferred. |
| `REQUESTS` | Client function or test code → Express endpoint. Match a statically identified service, HTTP method and path template. Mark the match as inferred. |
| `HANDLED_BY`, `USES_MIDDLEWARE` | Express endpoint → bound handler or middleware. |
| `READS`, `WRITES`, `USES_SCHEMA` | Function → Mongoose model or collection, or model → schema. Use declarations and recognizable driver calls only. A model looked up by its literal registered name is inferred, when exactly one model has that name in the package or, when it has none there, in the repository. |
| `TESTS` | Test file → source entity with import, call, render or endpoint evidence. |

**Eligible edges.** Impact analysis follows every relationship above except `TESTS`. It also skips every edge that starts in a test file. Because `IMPORTS` joins whole modules, a change to one function reaches its users through calls and references, and does not mark every importing module as affected. A change outside any named entity marks the module itself and then follows `IMPORTS`. A changed CSS rule marks its selectors.

For HTTP matching, combine known base URLs, mount paths and route prefixes. Preserve case and segment boundaries. An identifiable dynamic segment can match one route parameter. When several routes match, the one with the most literal segments is chosen, and a static localhost port limits the match to the application that listens on it. An address that is read from an environment variable, or is on localhost, can match when exactly one endpoint then remains for the method and the full path, with at least one literal segment. Any other unknown host, an arbitrary computed path or multiple plausible routes leaves the reference unresolved. A URL is followed through project functions that return it or pass it on, and the request then belongs to the function that supplies the path. A shared name alone cannot establish an edge.

For styles, require a local import or document link. Record a JSX or HTML reference to a matched selector with its own source range. A repeated selector in unrelated packages cannot establish a global dependency. Report computed styles and ambiguous matches as limitations. For MongoDB, report source-level access only. Never connect to the target database or infer the contents of a collection.

### 3.4 Worked Example

A developer adds a required field to `OrderSchema`. The graph shows why a checkout screen may need review. The arrows below follow **impact direction**. The inferred HTTP link makes the client-side portion of the path uncertain.

```mermaid
flowchart TD
    A["OrderSchema in order.ts"] -->|"Schema used by"| B["Order model"]
    B -->|"Written by"| C["createOrder handler"]
    C -->|"Handles"| D["POST /api/orders"]
    D -.->|"Inferred HTTP match"| E["placeOrder in api.ts"]
    E -->|"Called by"| F["Checkout in Checkout.tsx"]
    C --> G["Recommend orders.test.ts"]
    F --> H["Recommend Checkout.test.tsx"]
```

The report may recommend both existing tests when the corresponding mappings exist. It cannot establish that either test fails.

### 3.5 Acceptance Examples

| Requirement | Controlled input | Expected result |
| --- | --- | --- |
| FR-09–FR-11, FR-16 | A single commit containing all six supported extensions. | Each file uses the correct grammar. The index is available without a PR. |
| FR-11, FR-20 | A JSX component imports a TS helper through a resolved alias. The helper changes. | The component is a direct dependent with a source reference. |
| FR-12, FR-21 | A model used by the handler in §3.4 changes. | The affected endpoint is listed. The client path is marked inferred. |
| FR-12, FR-13 | Two services expose the same method and path and the client base URL is unknown. | Show the ambiguity and create no confirmed endpoint link. |
| FR-18–FR-21 | A function is deleted and its caller is removed from the head graph. | Retain the dependency evidence from the base graph. Never join steps across revisions. |
| FR-20, FR-29 | Only `.banner` changes in a stylesheet linked by a page containing `class="banner"`. | Report the page and selector evidence. An unrelated package with the same class is excluded. ML is unsupported for this change. |
| FR-23–FR-25 | A React test and a server test map to affected entities. | Rank each existing test file once, with a reason. No test code runs. |
| FR-07 | The base branch has new commits that are not in head. | Changes made only on the base branch are not reported. |
| FR-14, FR-20 | One function in a shared module changes, and two components import the module but only one calls the function. | Only the calling component is a dependent. |
| FR-18 | A file is renamed and one of its functions is edited. | The rename is reported at file level and only the edited function is modified. |
| FR-18 | Only comments and formatting change. | No entity is reported as changed. |
| FR-12, NFR-06 | A component sends its request through RTK Query. | The report lists a limitation and creates no endpoint link. |
| FR-29 | One eligible change each for the server, the client and both together. | Each receives a prediction when its category is validated, and UNSUPPORTED otherwise. |
| FR-02, NFR-09 | A repository with stored reports is disconnected. | Its clone, graphs, jobs and reports are deleted. |
| FR-31, FR-32, NFR-05 | The project lacks a key, the quota is exhausted or Gemini returns invalid evidence IDs. | Return the deterministic report, preserve available ML results and mark the AI status. |

### 3.6 Scoring Rules

Both scores run from 0 to 100. Each factor is limited to the range 0 to 1, multiplied by its weight, added up and multiplied by 100. The weights are starting values. They are versioned with the engine and may be tuned on reviewed examples.

| Score | Factor | Weight |
| --- | --- | --- |
| Structural impact | Affected entities ÷ 50 | 0.35 |
| Structural impact | Largest number of direct dependents of one changed entity ÷ 20 | 0.25 |
| Structural impact | Longest impact distance ÷ 6 | 0.20 |
| Structural impact | Layers reached (client, server, shared) ÷ 3 | 0.20 |
| Heuristic risk | Structural impact score ÷ 100 | 0.50 |
| Heuristic risk | Changed signatures, routes and schemas ÷ 5 | 0.20 |
| Heuristic risk | Added cyclomatic complexity ÷ 10, or 0 when complexity falls | 0.20 |
| Heuristic risk | 1 when a changed entity is part of a dependency cycle, otherwise 0 | 0.10 |

Affected entities, direct dependents and longest distance leave out entities that were changed themselves. Layers count those of changed and affected entities. Each entity with a changed signature, route or schema counts once, whatever the number of fields; added and deleted functions do not count as changed signatures. Direct dependents in base and head are joined. Signatures and complexity in test files do not count. Contributions are rounded to hundredths before they are added. A cycle has at least two entities and lies within one revision, base or head.

### 3.7 Failure Behaviour

| Situation | Required behaviour |
| --- | --- |
| A file cannot be parsed | Continue with the other files and list the file as a limitation. |
| A file or traversal limit is reached | Continue, mark the result as truncated and state the limit. |
| The total time or memory limit is reached | Stop the job and report the limit. |
| A revision is invalid or access is refused | Stop without a retry. |
| GitHub, Neo4j or the network fails temporarily | Retry at most three times, then fail the job. |
| ML fails or does not support the change | Keep the report and show UNAVAILABLE or UNSUPPORTED. |
| Gemini is disabled, over quota or returns invalid output | Keep the report and show the matching status. |

## 4. Machine Learning Specifications

### 4.1 Model Specification

| **Parameter** | **Specification** |
| --------------------------- | --------------------------------------------------------- |
| Problem domain | Just-in-Time Software Defect Prediction |
| Learning type | Supervised learning |
| Classification type | Binary classification |
| Pretrained encoder | microsoft/graphcodebert-base |
| Classifier | XGBoost |
| Baseline classifier | Numerical-feature-only XGBoost |
| Dimensionality reduction | PCA |
| Explainability | SHAP |
| Training dataset | SZZ-labelled historical commits of MERN repositories, stratified by change category |
| Initial dataset target | 2,000–5,000 commits, with at least 800 server, 800 client and 400 mixed |
| Model training | Offline |
| Model serving | FastAPI |
| Pretrained encoder training | Frozen encoder initially |

### 4.2 Numerical Feature Specification

The engine uses the same 25 numerical features during training and inference. Count each callable once, even when it is also a React component. Count eligible impact nodes once per matched entity, excluding containment and test-only links. Version any change to aggregation rules. Layer, file type and evidence quality remain evaluation metadata.

**Change category.** Decide the category from the roles of the changed JS, TS, JSX and TSX files, without test files.

| Category | Rule |
| --- | --- |
| `SERVER` | Server files, with or without shared files. |
| `CLIENT` | Client files, with or without shared files. |
| `MIXED` | Client and server files, or shared files only. |
| `UNSUPPORTED` | No supported code file, or only unclassified files. |

**Model eligibility.** The first version covers server, client and mixed changes. Evaluate each category separately, and predict only for categories that pass the validation rule in §4.5. HTML and CSS participate in structural impact analysis. An HTML/CSS-only change receives heuristic scores without an ML prediction. In a change that also contains code, HTML and CSS count towards the numerical features but not the embedding.

| **ID** | **Feature** | **Data type** | **Source** |
| ------ | ------------------------ | ------------- | ----------- |
| F01 | lines_added | Integer | Git diff |
| F02 | lines_deleted | Integer | Git diff |
| F03 | files_changed | Integer | Git diff |
| F04 | directories_changed | Integer | Git diff |
| F05 | change_entropy | Float | Git diff |
| F06 | relative_churn | Float | Git diff |
| F07 | functions_added | Integer | AST |
| F08 | functions_modified | Integer | AST |
| F09 | functions_deleted | Integer | AST |
| F10 | signature_changes | Integer | AST |
| F11 | complexity_delta | Integer | AST |
| F12 | imports_changed | Integer | AST |
| F13 | direct_impacts | Integer | Graph |
| F14 | transitive_impacts | Integer | Graph |
| F15 | max_impact_depth | Integer | Graph |
| F16 | affected_files | Integer | Graph |
| F17 | max_fan_in | Integer | Graph |
| F18 | max_fan_out | Integer | Graph |
| F19 | impact_ratio | Float | Graph |
| F20 | cycle_involvement | Binary | Graph |
| F21 | exported_symbols_changed | Integer | AST / Graph |
| F22 | previous_changes | Integer | Git history |
| F23 | recent_churn | Integer | Git history |
| F24 | mean_file_age | Float | Git history |
| F25 | previous_contributors | Integer | Git history |

**Definitions.** Exclude tests, generated files and unsupported file types. Read history as it was just before the change.

| ID | Definition |
| --- | --- |
| F01, F02 | Lines added; lines deleted. |
| F03, F04 | Changed files; distinct folders that contain them. |
| F05 | Entropy of changed lines across files, divided by its maximum. The value is 0 for one file. |
| F06 | (F01 + F02) ÷ number of lines in the changed files before the change, with a divisor of at least 1. |
| F07, F08, F09 | Callables added, modified and deleted. |
| F10 | Callables whose parameters or return type changed. |
| F11 | Total cyclomatic complexity of the changed callables after the change, minus before. |
| F12 | Import statements added plus removed. |
| F13, F14 | Distinct affected entities at distance 1; at distance 2 or more. |
| F15 | Longest shortest-path distance to an affected entity. |
| F16 | Distinct files that contain affected entities. |
| F17, F18 | Largest number of incoming, and of outgoing, eligible edges of one changed entity. |
| F19 | (F13 + F14) ÷ all entities that eligible edges can reach, counted once across both revisions. |
| F20 | 1 if a changed entity is part of a dependency cycle, otherwise 0. |
| F21 | Changed entities that are exported. |
| F22 | Distinct earlier commits that touched the changed files. |
| F23 | Lines added plus deleted in those files in the 90 days before the change. |
| F24 | Average age of the changed files in days, with 0 for a new file. |
| F25 | Distinct earlier authors of those files, counted by hashed email address. |

### 4.3 Hybrid Model Architecture

```mermaid
flowchart TD
    A["Eligible change"] --> B["Core analysis engine"]
    A --> C["GraphCodeBERT code embeddings"]
    B --> D[25 numerical features and validation]
    C --> E[768-dimensional embedding]
    E --> F["PCA candidate of 64 dimensions"]
    D --> G["Proposed 89 features"]
    F --> G
    G --> H[XGBoost binary classifier]
    H --> I[Defect risk score]
    H --> J[SHAP contributions]
```

**Code embedding.** Encode each changed callable before and after the change, with at most 512 tokens for each version. Use zeros for the missing side of an added or deleted callable. Subtract before from after, then average over all changed callables to obtain one 768-dimensional vector. A change without a changed callable has an unavailable embedding, which is recorded and handled by the same preprocessing during training and inference.

The proposed classifier combines 25 numerical features with 64 reduced embedding dimensions, producing an 89-dimensional input vector. The PCA dimensionality is provisional and shall be evaluated during model development.

### 4.4 Model Output Specification

The following illustrative response shows three selected contributions on the raw margin scale.

```json
{
    "predictionStatus": "SUCCESS",
    "modelVersion": "1.0.0",
    "featureSchemaVersion": "1.0.0",
    "predictedClass": 1,
    "riskScore": 0.78,
    "riskLevel": "HIGH",
    "shapScale": "raw_margin",
    "contributingFeatures": [
        {
            "feature": "transitive_impacts",
            "shapValue": 0.42
        },
        {
            "feature": "recent_churn",
            "shapValue": 0.31
        },
        {
            "feature": "signature_changes",
            "shapValue": 0.24
        }
    ]
}
```

The values above are illustrative. The full response also contains `changeCategory`, and the combined `code_embedding` contribution when an embedding is available.

**Class and risk level.** Choose the class threshold that gives the best F1-score on the validation set. A score at or above the threshold is `HIGH` with class 1. A score at or above half of the threshold is `MEDIUM`, and a lower score is `LOW`, both with class 0. Store the threshold with the model version.

SHAP contributions must identify their explanation scale, and the model score should only be presented as a calibrated probability if calibration has been validated.

### 4.5 Model Evaluation Requirements

| **Evaluation metric** | **Purpose** |
| --------------------- | -------------------------------------------------------- |
| Precision | Measure correctness of predicted defect-inducing changes |
| Recall | Measure detection of labelled defect-inducing changes |
| F1-score | Balance precision and recall |
| PR-AUC | Evaluate performance on imbalanced defect datasets |
| Brier score | Evaluate probability prediction quality |
| Confusion matrix | Identify classification errors |

Compare the following configurations on identical chronological splits. Report sample counts and class balance by layer and use a held-out repository where feasible.

| **Experiment** | **Input features** | **Purpose** |
| -------------- | ------------------------------------------------- | -------------------------------------------- |
| Model A | Git + historical metrics | Traditional defect-prediction baseline |
| Model B | Git + historical + AST + graph metrics | Evaluate custom analysis engine contribution |
| Model C | All numerical features + GraphCodeBERT embeddings | Evaluate hybrid model contribution |

**Validated category.** A category is validated when its test set has at least 100 commits, at least 20 of them labelled defect-inducing, and the PR-AUC of the released model is higher than the share of defect-inducing commits in that test set. The goal of the first version is to validate server, client and mixed changes. If a category fails, state it in the evaluation report and return UNSUPPORTED for it.

### 4.6 Dataset Selection and Labelling

1. Select repositories that use React, Express and MongoDB in the selected period, and that have at least 300 commits touching supported code. Use at least three repositories. No repository may supply more than half of the samples.
2. Exclude merge commits, commits that change only tests, documentation or generated files, and commits that change more than 50 supported files.
3. Exclude commits younger than 180 days, because their defects may not have been found yet.
4. Find candidate fixes from commit messages and linked issues. Exclude fixes that change more than 50 supported files.
5. Trace the lines that a fix removed or changed back to the commits that introduced them. Ignore comments, blank lines, formatting and tests.
6. Sample comparison commits from the same repositories, categories and periods.
7. Check at least 100 labels by hand, spread over the three categories, and report the share that is wrong.

The following repositories met rule 1 in a survey on 22 December 2026. The numbers count commits that touch client or server code, excluding merges and changes to more than 50 files. A fix is a commit whose message mentions a fix or bug, so these numbers are upper bounds and not defect labels.

| Repository | Server | Client | Mixed | Fixes |
| --- | --- | --- | --- | --- |
| danny-avila/LibreChat | 2,848 | 2,350 | 1,042 | 3,043 |
| growthbook/growthbook | 1,196 | 1,520 | 1,195 | 1,043 |
| overleaf/overleaf | 4,330 | 3,684 | 950 | 796 |
| hackforla/VRMS | 326 | 789 | 47 | 232 |
| idurar/idurar-erp-crm | 207 | 455 | 88 | 233 |
| **Total** | **8,907** | **8,798** | **3,322** | **5,347** |

BugsJS is not a training source, because it contains only server-side projects. Check the licence of each repository, and do not redistribute its source code with the dataset.

## 5. Non-Functional Requirements

| **ID** | **Category** | **Requirement** |
| ------ | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| NFR-01 | Security | The system shall not execute arbitrary source code or untrusted project scripts during repository analysis. |
| NFR-02 | Confidentiality | The system shall protect GitHub credentials, authenticated sessions and private repository data. It shall keep provider keys server-side and exclude secrets, personal data, source code and raw diffs from Gemini requests. External generation is disabled for private repositories in this version. For public repositories, only sanitized evidence with opaque IDs may leave the system. Stored reports shall contain source locations and hashes but no source text. |
| NFR-03 | Performance | The system shall enforce the configurable limits in §5.1 and report every limit that is reached. |
| NFR-04 | Reproducibility | The system shall record commit SHAs, engine and feature-schema versions, and applicable ML model, Gemini model and prompt versions. The same revisions and engine version shall produce an identical deterministic report, apart from timestamps. Generated explanations may vary. |
| NFR-05 | Reliability | The system shall return deterministic results when ML or Gemini is unavailable, disabled, rate-limited or times out. Invalid generated output shall never overwrite verified evidence. |
| NFR-06 | Transparency | The system shall report unresolved dependencies, incomplete analysis and unsupported source constructs. |
| NFR-07 | Maintainability | The system shall maintain modular implementation boundaries and automated tests for critical analysis functionality. The analysis engine shall run and be tested without the API, databases, queue or Python service. Each row in §3.5 shall have an automated test. |
| NFR-08 | ML consistency | The system shall use consistent feature definitions and preprocessing transformations during training and inference. The analysis engine shall be the only component that calculates the 25 numerical features. |
| NFR-09 | Data retention | The system shall keep the graphs of the five most recent indexes of each repository, and keep reports until the repository is disconnected. Disconnection shall delete all data derived from the repository. Sessions shall expire after at most 7 days. |
| NFR-10 | Error reporting | The system shall report every failure with a stable error code and a message that names the cause. It shall not expose credentials, internal paths or data of other users. |

### 5.1 Default Limits

| Limit | Default |
| --- | --- |
| Source files per revision | 10,000 |
| Size of one source file | 1 MB |
| Total time of one analysis | 10 minutes |
| Memory of the engine process | 6 GB |
| Traversal depth | 10 |
| Affected entities | 5,000 |
| Nodes in one graph response | 300 |
| Analyses running at once in one worker | 1 |

## 6. Functional Requirements Summary

| **Module ID** | **Module name** | **FR range** | **P0** | **P1** | **Total** |
| ------------- | ---------------------------------------- | ------------ | ------ | ------ | --------- |
| M01 | Authentication and repository management | FR-01–04 | 0 | 4 | 4 |
| M02 | Git ingestion | FR-05–08 | 4 | 0 | 4 |
| M03 | Syntax and semantic analysis | FR-09–13 | 5 | 0 | 5 |
| M04 | Dependency graph and repository explorer | FR-14–17 | 3 | 1 | 4 |
| M05 | Change detection and impact analysis | FR-18–22 | 5 | 0 | 5 |
| M06 | Frontend and backend test recommendation | FR-23–25 | 3 | 0 | 3 |
| M07 | Machine learning | FR-26–30 | 3 | 2 | 5 |
| M08 | AI explanations | FR-31–32 | 0 | 2 | 2 |
| M09 | Application interface and orchestration | FR-33–35 | 1 | 2 | 3 |
| **Total** | **9 modules** | **FR-01–35** | **24** | **11** | **35** |

## 7. Assumptions and Constraints

| **ID** | **Assumption or constraint** |
| ------ | ---------------------------------------------------------------------------------------------------------------------- |
| AC-01 | Analyze MERN repositories containing JS, TS, JSX, TSX, HTML and CSS, including client, server and shared packages. |
| AC-02 | Dedicated framework support covers React components and hooks, Express routes and middleware, and static Mongoose or native MongoDB driver access. |
| AC-03 | The supported source extensions are `.js`, `.ts`, `.jsx`, `.tsx`, `.html` and `.css`. Configuration files provide context only. Other languages, browser rendering, full CSS cascade simulation and live database inspection are excluded. |
| AC-04 | Dependency resolution is based on static analysis and may not resolve dynamic runtime relationships. |
| AC-05 | Only existing Jest and Vitest files are ranked. Generated scenarios are separate. Automatic test execution and browser automation remain excluded. |
| AC-06 | Remote GitHub operations and Gemini require network access and valid credentials. Gemini use is subject to free-tier eligibility and quota. Local deterministic analysis works offline. |
| AC-07 | ML training depends on sufficiently representative labelled commits for server, client and mixed changes. HTML/CSS-only changes stay outside the ML scope. |
| AC-08 | SZZ labels are estimates and may contain errors. |
| AC-09 | RAG, vector databases including pgvector, repository Q&A, LLM fine-tuning, autonomous agents, automated PR comments, webhooks, incremental graph indexing, working-tree analysis and advanced coverage integration remain excluded. GraphCodeBERT embeddings serve only the ML classifier. |
| AC-10 | Development shall be completed within 10–12 weeks by three student developers. Priority order: analysis engine, ML, frontend, backend and orchestration, CLI. An internal runner exercises the engine until the CLI is available. |
| AC-11 | HTTP matching covers fetch and Axios, and supertest in test files. RTK Query, GraphQL clients and generated API clients are reported as limitations. |
| AC-12 | Dependencies of the analyzed project are not installed. Calls on values whose type comes from a missing library may therefore stay unresolved. |

## 8. Design Decisions

### 8.1 Settled

| Decision | Result |
| --- | --- |
| Language of M02–M06 | TypeScript on Node.js. M07 and M08 use Python, except for the 25 features, which the engine calculates. |
| Parsers | `web-tree-sitter` and TypeScript 6 |
| Base of a comparison | Merge base |
| Session storage | Redis |
| Gemini for private repositories | Disabled in this version |
| ML scope | Server, client and mixed changes |
| Feature formulas and scoring rules | §4.2 and §3.6 |

### 8.2 To be settled by evaluation

- PCA dimensionality. 64 is the starting value.
- Tuning of the scoring weights in §3.6.
- Whether the model score is calibrated well enough to be called a probability.
- Which change categories pass the validation rule in §4.5.
- Supported free-tier Gemini model and request limits for the deployment project.

## 9. Change History

### Amendment, 2 January 2027

| Ref | Change | Affected |
| --- | --- | --- |
| [0007](decisions/0007-cross-layer-matching.md) | How requests, models and tests are matched across layers: URLs followed through functions, addresses from the environment or on localhost, models looked up by name, and supertest | §3.3, AC-11 |

### Amendment, 30 December 2026

| Ref | Change | Affected |
| --- | --- | --- |
| [0005](decisions/0005-class-member-links.md) | A class component references its own methods, and any other class its own constructor, so that impact reaches their users | §3.3 |

### Version 3.0, 22 December 2026

The team reviewed the architecture proposal and accepted its resolutions, except C4, which it replaced with full MERN coverage. No requirement was removed or renumbered.

| Ref | Change | Affected |
| --- | --- | --- |
| C1 | FR-12 raised from P1 to P0, because FR-21 and FR-24 depend on it | FR-12, §6 |
| C2 | Inheritance and CSS imports mapped to existing relationship types | FR-11, §3.3 |
| C3 | One embedding defined from the before and after versions | FR-27, §4.3 |
| C4 | **Team decision:** ML covers server, client and mixed changes from MERN repositories. BugsJS removed as a source. | FR-26–FR-29, §4.1, §4.2, §4.5, §4.6, AC-07 |
| C5 | Gemini disabled for private repositories | FR-31, NFR-02 |
| A1 | Comparison starts from the merge base | FR-07, §3.5 |
| A2 | Entity key and ID separated | FR-14, FR-18 |
| A3 | Eligible edges defined | FR-20, §3.3 |
| A4 | External references separated from unresolved ones | FR-13 |
| A5, A6 | Renames, comments and formatting defined | FR-07, FR-18 |
| A7 | Inline route handlers named | FR-10 |
| A8 | Churn window and label window defined | FR-08, §4.6 |
| A9 | Embedding contributions combined | FR-30 |
| M1 | Scoring rules and feature formulas added | FR-22, §3.6, §4.2 |
| M2 | Default limits added. File and memory limits are higher than first proposed, because current large MERN projects need them. | NFR-03, §5.1 |
| M3 | Deletion and retention added | FR-02, NFR-09 |
| M4 | Access is checked again | FR-04 |
| M5 | Optional `revision` parameter added | §2.1 |
| M6 | Manifest and configuration changes reported as a limitation | FR-07 |
| New | Definitions, users and environment, error responses, exit codes, failure behaviour and NFR-10 | Front matter, §2, §3.7, §5 |
| New | Change category rule, risk levels, validated-category rule and dataset selection rules | §4.2, §4.4–§4.6 |

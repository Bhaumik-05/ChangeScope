# ChangeScope — Software Requirements Specification

**Version 2.1** · Full-stack MERN analysis · 35 functional requirements · 9 modules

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

**Product boundary.** MERN describes the repositories under analysis. ChangeScope keeps PostgreSQL and Drizzle for application data, Neo4j for revision graphs, Fastify and BullMQ for orchestration, React for the dashboard and Python/FastAPI for ML and Gemini. A local index or comparison can run in memory without these hosted services.

The first release targets a single repository, including monorepos. It supports partial stacks. Missing layers shall not prevent analysis of the files present. The requirements follow an IEEE 830 and ISO/IEC/IEEE 29148-inspired structure.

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
- **Processing** — Initiate GitHub OAuth authentication, validate the authorization response, retrieve the user's GitHub identity, create or retrieve the corresponding user account and establish a secure session using Better Auth.
- **Output** — Authenticated user profile, session information and authentication status.

#### FR-02 — GitHub Repository Management

**Priority** — P1

The system shall allow authenticated users to connect, view and disconnect authorized GitHub repositories.

- **Input** — Authenticated user session, GitHub App installation identifier and selected repository identifier.
- **Processing** — Retrieve accessible repositories through the GitHub API, verify repository authorization and store the selected repository metadata in PostgreSQL.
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
- **Processing** — Validate the user session, verify repository authorization and determine whether the requested operation is permitted.
- **Output** — Authorized resource response or an authentication/authorization error.

### M02 — Git Ingestion

**Description** — This module retrieves repository source code, identifies project structure, extracts revision differences and collects historical Git information required by the analysis engine and ML pipeline.

**Technology** — Native Git and filesystem access, with simple-git as the Node.js option. The implementation language for M02–M05 remains open in §8.

#### FR-05 — Repository Retrieval and Revision Resolution

**Priority** — P0

The system shall retrieve local or authorized remote Git repositories and resolve selected revisions into immutable commit SHAs.

- **Input** — Local repository path or authorized remote repository URL, Git credentials where required and selected revision references.
- **Processing** — Validate the Git repository, clone or access repository contents and resolve branch names, tags or commit references using Git commands.
- **Output** — Validated repository reference, local processing location and resolved commit SHAs.

#### FR-06 — Repository Structure Discovery

**Priority** — P0

The system shall discover all six supported file types and identify client, server, shared and test code where evidence permits.

- **Input** — Repository reference and selected commit SHA.
- **Processing** — Enumerate tracked files. Inspect package manifests, workspace and compiler settings as data. Use imports and framework registrations to identify roles. A directory name alone is insufficient. Exclude generated builds and vendored dependencies from parsing.
- **Output** — File tree with paths, package boundaries, file types, roles and reasons for skipped or unclassified files.

#### FR-07 — Source Snapshot and Git Difference Extraction

**Priority** — P0

The system shall extract source-code snapshots and identify differences between selected base and head revisions.

- **Input** — Repository reference, base commit SHA and head commit SHA.
- **Processing** — Retrieve source contents from both revisions, execute Git difference operations and classify files as added, modified, deleted or renamed. Extract corresponding line-level changes and source contents.
- **Output** — Base snapshot, head snapshot, changed-file collection and line-level difference information.

#### FR-08 — Historical Git Metrics Extraction

**Priority** — P0

The system shall extract historical repository statistics required for ML feature generation.

- **Input** — Repository reference, analysis revision, changed-file collection and historical observation window.
- **Processing** — Analyze Git history available before the analyzed change to calculate previous changes, recent churn, file age and contributor statistics.
- **Output** — Historical metrics associated with the analyzed code change.

### M03 — Syntax and Semantic Analysis

**Description** — M03 converts each file into source-located entities and connects them within and across application layers.

**Technology** — Tree-sitter grammars for JavaScript, TypeScript, TSX, HTML and CSS. The TypeScript Compiler API resolves code references within each supported project configuration.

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
- **Processing** — Extract files, functions, classes, methods, variables, interfaces, types, imports, exports, React components and hooks. Extract HTML references, CSS rules and selectors. Store declaration ranges, signatures where applicable and content hashes. Calculate cyclomatic complexity only for executable functions and methods.
- **Output** — Typed entities and references with revision, package, file, source range and applicable structural metrics.

#### FR-11 — Module, React and Asset Dependencies

**Priority** — P0

The system shall resolve dependencies across JavaScript, TypeScript, JSX, TSX, HTML and CSS where static evidence permits.

- **Input** — Normalized entities, source snapshots and compiler configuration.
- **Processing** — Resolve ES modules, static CommonJS imports, aliases, calls, type references and inheritance. Resolve JSX components through their bindings and track custom hook use. Resolve local HTML scripts, stylesheet links, CSS imports and direct CSS module references. Match literal class or ID uses only within a linked or imported stylesheet context.
- **Output** — Typed file and symbol relationships with evidence. Report ambiguous selectors, computed class names and unresolved bindings separately.

#### FR-12 — Express Routes, HTTP Clients and MongoDB Access

**Priority** — P1

The system shall trace statically recognizable requests from React through Express to MongoDB access in the same repository.

- **Input** — Source entities, resolved references, literal HTTP calls, route registrations and database access expressions.
- **Processing** — Compose Express router prefixes and identify methods, middleware and handlers. Match fetch and Axios calls using the method, normalized path and service context. Preserve path parameters. Trace Mongoose schema, model and query references and native driver collection calls from their enclosing functions. Apply §3.3 when a match is uncertain.
- **Output** — Endpoint, schema, model and collection entities, typed relationships, read/write classifications and unresolved candidates with source locations.

#### FR-13 — Dependency Evidence and Resolution Status

**Priority** — P0

The system shall retain evidence for each dependency and separately report unresolved references.

- **Input** — Candidate relationships, source expressions, locations and resolver diagnostics.
- **Processing** — Classify each candidate as resolved, inferred or unresolved. Record the matching rule and the evidence on both sides of a cross-layer match. Retain ambiguity details without selecting an arbitrary target.
- **Output** — Source-located edges, diagnostics and resolution status for each attempted match.

### M04 — Dependency Graph and Repository Explorer

**Description** — This module constructs, stores and retrieves revision-specific dependency graphs and enables repository exploration independently of code changes.

**Technology** — Neo4j, in-memory graph algorithms and React Flow. The storage adapter follows the engine choice in §8.

#### FR-14 — Unified Dependency Graph Construction

**Priority** — P0

The system shall construct one directed, typed graph per repository revision across all supported layers.

- **Input** — Normalized entities, module boundaries and dependency evidence.
- **Processing** — Create file, package, symbol, component, hook, route, data-access and style nodes as applicable. Use revision-scoped identities and the edge directions in §3.3. Index incoming and outgoing edges separately.
- **Output** — Nodes, edges and evidence records that can be queried by revision, file, layer or entity.

#### FR-15 — Revision-Specific Graph Management

**Priority** — P0

The system shall maintain revision-specific dependency graphs using in-memory processing and Neo4j persistence.

- **Input** — Repository identifier, revision identifier and constructed dependency graph.
- **Processing** — Associate graph entities with the corresponding repository and revision. Maintain in-memory adjacency structures for local analysis and persist hosted repository indexes in Neo4j.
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
- **Processing** — Match entities using file mappings, qualified names and scoped identities. Compare content hashes and ranges. Detect changes to JSX, HTML attributes, styles, routes and schemas. Retain a file-level change when a finer match cannot be established.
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
- **Processing** — Run reverse multi-source BFS separately on each graph. Seed deletions in base, additions in head and modifications in both. Track visited nodes and shortest paths per revision. Combine results only after traversal. Mark any path containing an inferred edge as inferred. Exclude unresolved candidates from traversal.
- **Output** — Distinct direct and transitive dependents, revision-specific distances and any truncation or uncertainty flags.

#### FR-21 — Impact Evidence and Affected Resources

**Priority** — P0

The system shall show which files, components, routes, handlers and data-access entities may be affected, with an evidence path for each reported impact.

- **Input** — Traversal results, source locations and revision identities.
- **Processing** — Reconstruct a representative shortest path within its source revision. Show the triggering change, edge types, source locations and confidence. Report direct impacts at distance one and indirect impacts at greater distances.
- **Output** — Affected resources grouped by layer, impact distances and traceable paths. Unresolved links appear as limitations.

#### FR-22 — Structural Impact and Heuristic Risk Scoring

**Priority** — P0

The system shall calculate deterministic structural impact and heuristic risk scores while reporting analysis limitations.

- **Input** — Changed-entity metrics, affected-entity metrics, dependency depth, graph connectivity and structural change information.
- **Processing** — Apply predefined scoring rules to quantify structural impact and heuristic risk. Identify contributing factors and record unresolved dependencies or traversal limitations.
- **Output** — Structural impact score, heuristic risk score, contributing factors and analysis limitations.

### M06 — Frontend and Backend Test Recommendation

**Description** — This module recommends existing frontend and backend test files using dependency evidence. It does not execute the tests.

**Supported testing frameworks** — Jest and Vitest.

#### FR-23 — Frontend and Backend Test Discovery

**Priority** — P0

The system shall discover existing Jest and Vitest test files for React, shared code and server modules.

- **Input** — Repository tree, package context and statically readable test configuration.
- **Processing** — Recognize test directories and test or spec filename conventions in JS, TS, JSX and TSX. Classify files using local imports and package context.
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

**Description** — This module estimates defect risk for changes represented in the training and evaluation data. Static analysis covers all six file types independently of ML availability.

**Technology** — GraphCodeBERT, XGBoost, PCA, SHAP, PyTorch, Hugging Face Transformers, NumPy, Pandas, scikit-learn, FastAPI.

#### FR-26 — Historical Dataset Generation

**Priority** — P0

The system shall generate a labelled historical dataset of commits from repositories with supported application layers using BugsJS evidence, Git history and SZZ-based labelling.

- **Input** — Selected MERN repositories, historical commits, available BugsJS bug-fix evidence and SZZ labelling configuration.
- **Processing** — Identify candidate bug-fixing commits, trace modified lines to candidate defect-inducing commits using SZZ and collect comparison commits with sufficient observation history. Record the repository, parent and head SHAs, affected layers, file types and label provenance. Keep future bug-fix evidence out of inference features.
- **Output** — Historical commit dataset containing repository identifiers, commit SHAs, parent SHAs and inferred binary defect labels.

#### FR-27 — ML Feature and Code Embedding Extraction

**Priority** — P0

The system shall extract consistent numerical features and pretrained GraphCodeBERT embeddings from historical and live code changes.

- **Input** — Git metrics, AST metrics, dependency graph metrics, historical metrics and before/after source-code snippets.
- **Processing** — Compute the 25 features in §4.2 and record the change category. For supported samples, encode before/after JS, TS, JSX or TSX snippets with consistent preprocessing. Keep HTML and CSS out of the encoder. Record unavailable inputs explicitly.
- **Output** — Versioned features, embedding when applicable and an eligibility status with a reason.

#### FR-28 — ML Model Training and Evaluation

**Priority** — P0

The system shall train and evaluate an XGBoost classifier using numerical software metrics and pretrained code embeddings.

- **Input** — Labelled feature dataset, code embeddings, training configuration and model hyperparameters.
- **Processing** — Partition the dataset chronologically, preprocess numerical features, fit dimensionality reduction using training data only, combine numerical features with reduced embeddings and train the XGBoost classifier. Evaluate performance using unseen validation and test samples.
- **Output** — Trained XGBoost model, preprocessing artifacts, feature schema and evaluation results.

#### FR-29 — Defect Risk Prediction

**Priority** — P1

The system shall estimate the defect risk associated with an analyzed code change using the trained model and its versioned preprocessing pipeline.

- **Input** — Numerical feature vector, changed-code snippets, feature-schema version and model version.
- **Processing** — Check the change category against the evaluated model scope. If eligible, validate the schema, apply stored transformations and run XGBoost. For HTML/CSS-only changes or unsupported categories, return UNSUPPORTED without a numeric ML score. If inference fails, return UNAVAILABLE. Preserve structural and heuristic results in both cases.
- **Output** — Prediction status, model version and either an estimated defect-risk score, class and risk category or a reason for withholding the prediction.

#### FR-30 — Model Explainability and Comparative Evaluation

**Priority** — P1

The system shall explain ML predictions using SHAP and compare hybrid classifier performance against a numerical-feature-only baseline.

- **Input** — Trained models, processed feature vectors, prediction results and held-out evaluation dataset.
- **Processing** — Calculate SHAP feature contributions for individual predictions. Evaluate numerical-only and hybrid models using consistent dataset partitions and classification metrics. Identify the contribution of engineered features and code embeddings.
- **Output** — Prediction-level feature contributions, comparative evaluation metrics and model performance report.

### M08 — AI Explanations

**Description** — Gemini summarizes the current analysis and suggests scenarios. It has no role in discovering dependencies, assigning test ranks, training the classifier or calculating risk scores.

**Technology** — Google Gemini Developer API through the server-side [Google Gen AI Python SDK](https://github.com/googleapis/python-genai) (`google-genai`). Store `GEMINI_API_KEY` in server secrets and select a supported Flash-family model with `GEMINI_MODEL`.

**Student deployment.** Use a project with billing disabled and a model eligible for the available free quota. Verify [pricing](https://ai.google.dev/gemini-api/docs/pricing), [rate limits](https://ai.google.dev/gemini-api/docs/rate-limits) and [data-use terms](https://ai.google.dev/gemini-api/terms) before enabling the integration. If free access is unavailable or exhausted, skip generation. Never switch to paid inference automatically.

#### FR-31 — AI-Generated Analysis Explanation

**Priority** — P1

The system shall use the Gemini API to explain changes and potential impacts using only evidence in the current report.

- **Input** — Permitted, sanitized change categories, opaque entity IDs, evidence paths, impact metrics, limitations and available ML results or SHAP contributions.
- **Processing** — Apply NFR-02 before any request. Send one bounded request for the summary and FR-32 suggestions. Validate the response schema and evidence identifiers. Discard unsupported references. Omit ML interpretation when no prediction exists. Never change measured results based on generated text.
- **Output** — A labelled AI summary with evidence references and optional risk explanation, or a disabled, quota-limited or unavailable status.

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
- **Processing** — Validate command arguments, invoke the corresponding core engine pipeline and format the returned repository index or analysis result.
- **Output** — Terminal analysis summary, structured JSON report and command execution status.

#### FR-34 — Asynchronous Analysis and Report Management

**Priority** — P1

The system shall provide asynchronous repository indexing and change analysis through the REST API, including job-status tracking and report persistence.

- **Input** — Authorized API request, repository identifier, selected revision or base/head revisions and requested analysis type.
- **Processing** — Validate the request, create an analysis job and enqueue it using BullMQ. Execute the appropriate core engine pipeline through a worker, invoke intelligence services where applicable, combine results and persist the final report.
- **Output** — Job identifier, execution status, progress information and persisted analysis report.

#### FR-35 — Interactive Analysis Dashboard

**Priority** — P1

The system shall provide a web dashboard for repository exploration, manual pull request analysis, impact visualization, test recommendations, risk predictions and analysis history.

- **Input** — Authenticated user session, repository selection, revision selection, analysis identifier and user interaction parameters.
- **Processing** — Retrieve repository and analysis information through authorized REST APIs, submit indexing or analysis requests, monitor job status and render layer-filtered graphs, change paths and confidence markers. Separate existing tests from AI suggestions and distinguish structural impact, heuristic risk and optional ML results.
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
| GET | /repositories/:id/graph | Retrieve dependency graph | FR-17 |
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

### 2.2 Command-Line Interface

| **Command** | **Description** | **Associated FR** |
| -------------------------------------------------- | ------------------------------------------ | ----------------- |
| changescope init | Initialize local project configuration | FR-33 |
| changescope index --ref HEAD | Index a selected repository revision | FR-16, FR-33 |
| changescope analyze --base main --head HEAD | Analyze differences between revisions | FR-18–FR-25 |
| changescope analyze --base main --head HEAD --json | Generate a structured JSON analysis report | FR-33 |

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
| `IMPORTS`, `CALLS`, `REFERENCES` | Module or symbol → resolved module or declaration. |
| `RENDERS`, `USES_HOOK` | React component → bound JSX component or custom hook. |
| `LOADS_SCRIPT`, `LOADS_STYLE`, `USES_STYLE` | Document or component → local asset or selector. A direct binding can be resolved. A unique literal class match is inferred. |
| `REQUESTS` | Client function → Express endpoint. Match a statically identified service, HTTP method and path template. Mark the match as inferred. |
| `HANDLED_BY`, `USES_MIDDLEWARE` | Express endpoint → bound handler or middleware. |
| `READS`, `WRITES`, `USES_SCHEMA` | Function → Mongoose model or collection, or model → schema. Use declarations and recognizable driver calls only. |
| `TESTS` | Test file → source entity with import, call, render or endpoint evidence. |

For HTTP matching, combine known base URLs, mount paths and route prefixes. Preserve case and segment boundaries. An identifiable dynamic segment can match one route parameter. An unknown host, arbitrary computed path or multiple plausible routes leaves the reference unresolved. A shared name alone cannot establish an edge.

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
| FR-31, FR-32, NFR-05 | The project lacks a key, the quota is exhausted or Gemini returns invalid evidence IDs. | Return the deterministic report, preserve available ML results and mark the AI status. |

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
| Training dataset | BugsJS evidence and SZZ-labelled historical commits, stratified by application layer |
| Initial dataset target | 2,000–5,000 commits |
| Model training | Offline |
| Model serving | FastAPI |
| Pretrained encoder training | Frozen encoder initially |

### 4.2 Numerical Feature Specification

The engine uses the same 25 numerical features during training and inference. Count each callable once, even when it is also a React component. Count eligible impact nodes once per matched entity, excluding containment and test-only links. Version any change to aggregation rules. Layer, file type and evidence quality remain evaluation metadata.

**Model eligibility.** Evaluate server, client and mixed changes separately. Do not apply a model trained only on server changes to a client or mixed change without validation. HTML and CSS participate in structural impact analysis. An HTML/CSS-only change receives heuristic scores without an ML prediction. A mixed change requires a validated preprocessing policy for its combination of file types.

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

The values above are illustrative. SHAP contributions must identify their explanation scale, and the model score should only be presented as a calibrated probability if calibration has been validated.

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

## 5. Non-Functional Requirements

| **ID** | **Category** | **Requirement** |
| ------ | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| NFR-01 | Security | The system shall not execute arbitrary source code or untrusted project scripts during repository analysis. |
| NFR-02 | Confidentiality | The system shall protect GitHub credentials, authenticated sessions and private repository data. It shall keep provider keys server-side and exclude secrets, personal data, source code and raw diffs from Gemini requests. External generation is disabled by default for private repositories. Only explicitly authorized, sanitized summaries may leave the system. |
| NFR-03 | Performance | The system shall enforce configurable repository size, analysis duration and graph traversal limits. |
| NFR-04 | Reproducibility | The system shall record commit SHAs, engine and feature-schema versions, and applicable ML model, Gemini model and prompt versions. Generated explanations may vary. |
| NFR-05 | Reliability | The system shall return deterministic results when ML or Gemini is unavailable, disabled, rate-limited or times out. Invalid generated output shall never overwrite verified evidence. |
| NFR-06 | Transparency | The system shall report unresolved dependencies, incomplete analysis and unsupported source constructs. |
| NFR-07 | Maintainability | The system shall maintain modular implementation boundaries and automated tests for critical analysis functionality. |
| NFR-08 | ML consistency | The system shall use consistent feature definitions and preprocessing transformations during training and inference. |

## 6. Functional Requirements Summary

| **Module ID** | **Module name** | **FR range** | **P0** | **P1** | **Total** |
| ------------- | ---------------------------------------- | ------------ | ------ | ------ | --------- |
| M01 | Authentication and repository management | FR-01–04 | 0 | 4 | 4 |
| M02 | Git ingestion | FR-05–08 | 4 | 0 | 4 |
| M03 | Syntax and semantic analysis | FR-09–13 | 4 | 1 | 5 |
| M04 | Dependency graph and repository explorer | FR-14–17 | 3 | 1 | 4 |
| M05 | Change detection and impact analysis | FR-18–22 | 5 | 0 | 5 |
| M06 | Frontend and backend test recommendation | FR-23–25 | 3 | 0 | 3 |
| M07 | Machine learning | FR-26–30 | 3 | 2 | 5 |
| M08 | AI explanations | FR-31–32 | 0 | 2 | 2 |
| M09 | Application interface and orchestration | FR-33–35 | 1 | 2 | 3 |
| **Total** | **9 modules** | **FR-01–35** | **23** | **12** | **35** |

## 7. Assumptions and Constraints

| **ID** | **Assumption or constraint** |
| ------ | ---------------------------------------------------------------------------------------------------------------------- |
| AC-01 | Analyze MERN repositories containing JS, TS, JSX, TSX, HTML and CSS, including client, server and shared packages. |
| AC-02 | Dedicated framework support covers React components and hooks, Express routes and middleware, and static Mongoose or native MongoDB driver access. |
| AC-03 | The supported source extensions are `.js`, `.ts`, `.jsx`, `.tsx`, `.html` and `.css`. Configuration files provide context only. Other languages, browser rendering, full CSS cascade simulation and live database inspection are excluded. |
| AC-04 | Dependency resolution is based on static analysis and may not resolve dynamic runtime relationships. |
| AC-05 | Only existing Jest and Vitest files are ranked. Generated scenarios are separate. Automatic test execution and browser automation remain excluded. |
| AC-06 | Remote GitHub operations and Gemini require network access and valid credentials. Gemini use is subject to free-tier eligibility and quota. Local deterministic analysis works offline. |
| AC-07 | ML training depends on the availability of sufficiently representative labelled historical commits. |
| AC-08 | SZZ labels are estimates and may contain errors. |
| AC-09 | RAG, vector databases including pgvector, repository Q&A, LLM fine-tuning, autonomous agents, automated PR comments, webhooks, incremental graph indexing, working-tree analysis and advanced coverage integration remain excluded. GraphCodeBERT embeddings serve only the ML classifier. |
| AC-10 | Development shall be completed within 10–12 weeks by three student developers. |

## 8. Open Design Decisions

The team must confirm the M02–M05 implementation language before coding. The TypeScript Compiler API requires Node.js. A Python implementation would need a Node.js bridge for semantic resolution. The languages of analyzed files do not determine the engine language.

The following choices also require validation during implementation.

- Availability and representativeness of the labelled dataset.
- Exact numerical feature formulas.
- Risk classification thresholds and score calibration.
- PCA dimensionality.
- Eligibility of client and mixed changes for each trained model.
- Supported free-tier Gemini model and request limits for the deployment project.

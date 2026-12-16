# ChangeScope — Software Requirements Specification

**Version:** 2.0  
**Scope:** Intelligent code change impact analysis and regression risk prediction for JavaScript and TypeScript backend applications.

This specification defines the functional requirements, interfaces, processing pipelines, machine learning specifications and non-functional requirements for ChangeScope. Its organization is inspired by IEEE 830 and ISO/IEC/IEEE 29148.

## 1. Functional Requirements

| Priority | Meaning |
| --- | --- |
| P0 | Essential for the core analysis engine and ML development. |
| P1 | Required for the integrated final product and demonstration. |

### M01 — Authentication and Repository Management

**Description:** This module manages user authentication, session management, GitHub repository authorization and access control for repository data and analysis reports.

**Technology:** Better Auth, GitHub OAuth, GitHub App, PostgreSQL, Drizzle ORM.

#### FR-01 — User Authentication and Session Management

**Priority:** P1

The system shall authenticate users through GitHub OAuth and maintain secure authenticated sessions.

- **Input:** GitHub authentication request, OAuth authorization code and state parameter.
- **Processing:** Initiate GitHub OAuth authentication, validate the authorization response, retrieve the user's GitHub identity, create or retrieve the corresponding user account and establish a secure session using Better Auth.
- **Output:** Authenticated user profile, session information and authentication status.

#### FR-02 — GitHub Repository Management

**Priority:** P1

The system shall allow authenticated users to connect, view and disconnect authorized GitHub repositories.

- **Input:** Authenticated user session, GitHub App installation identifier and selected repository identifier.
- **Processing:** Retrieve accessible repositories through the GitHub API, verify repository authorization and store the selected repository metadata in PostgreSQL.
- **Output:** Connected repository information, repository list or repository disconnection status.

#### FR-03 — Repository Revision and Pull Request Retrieval

**Priority:** P1

The system shall retrieve branches, commits and pull requests associated with an authorized repository.

- **Input:** Repository identifier, selected branch and optional pagination parameters.
- **Processing:** Retrieve repository revision information through the GitHub API, normalize the response and associate available revisions with their commit identifiers.
- **Output:** Branch list, commit history and pull request information containing base and head revisions.

#### FR-04 — Repository and Report Access Control

**Priority:** P1

The system shall restrict access to repository information, analysis jobs and reports to authorized users.

- **Input:** User session, requested resource identifier and requested operation.
- **Processing:** Validate the user session, verify repository authorization and determine whether the requested operation is permitted.
- **Output:** Authorized resource response or an authentication/authorization error.

### M02 — Git Ingestion

**Description:** This module retrieves repository source code, identifies project structure, extracts revision differences and collects historical Git information required by the analysis engine and ML pipeline.

**Technology:** simple-git, native Git, Node.js filesystem APIs.

#### FR-05 — Repository Retrieval and Revision Resolution

**Priority:** P0

The system shall retrieve local or authorized remote Git repositories and resolve selected revisions into immutable commit SHAs.

- **Input:** Local repository path or authorized remote repository URL, Git credentials where required and selected revision references.
- **Processing:** Validate the Git repository, clone or access repository contents and resolve branch names, tags or commit references using Git commands.
- **Output:** Validated repository reference, local processing location and resolved commit SHAs.

#### FR-06 — Repository Structure Discovery

**Priority:** P0

The system shall discover repository file structure, package boundaries and supported JavaScript and TypeScript backend source files.

- **Input:** Repository reference and selected commit SHA.
- **Processing:** Enumerate tracked files, inspect package and compiler configurations, identify package boundaries, classify supported source extensions and exclude unsupported or generated files from source analysis.
- **Output:** Repository file tree, package information, supported source-file collection and excluded-file information.

#### FR-07 — Source Snapshot and Git Difference Extraction

**Priority:** P0

The system shall extract source-code snapshots and identify differences between selected base and head revisions.

- **Input:** Repository reference, base commit SHA and head commit SHA.
- **Processing:** Retrieve source contents from both revisions, execute Git difference operations and classify files as added, modified, deleted or renamed. Extract corresponding line-level changes and source contents.
- **Output:** Base snapshot, head snapshot, changed-file collection and line-level difference information.

#### FR-08 — Historical Git Metrics Extraction

**Priority:** P0

The system shall extract historical repository statistics required for ML feature generation.

- **Input:** Repository reference, analysis revision, changed-file collection and historical observation window.
- **Processing:** Analyze Git history available before the analyzed change to calculate previous changes, recent churn, file age and contributor statistics.
- **Output:** Historical metrics associated with the analyzed code change.

### M03 — Syntax and Semantic Analysis

**Description:** This module converts JavaScript and TypeScript source code into syntax trees, extracts meaningful code entities and resolves semantic relationships between those entities.

**Technology:** Tree-sitter, Tree-sitter JavaScript grammar, Tree-sitter TypeScript grammar, TypeScript Compiler API.

#### FR-09 — Source Code Syntax Parsing

**Priority:** P0

The system shall generate syntax trees for supported JavaScript and TypeScript source files using the appropriate Tree-sitter grammar.

- **Input:** Source-file path, source-code content, language identifier and revision identifier.
- **Processing:** Determine the source language using its file extension, select the corresponding Tree-sitter grammar and parse the source content into a syntax tree. Record syntax errors where encountered.
- **Output:** Parsed syntax tree, source-file metadata and parsing diagnostics.

#### FR-10 — Code Entity and Structural Metric Extraction

**Priority:** P0

The system shall extract meaningful code entities and structural metrics into a unified intermediate representation.

- **Input:** Parsed syntax trees and associated source-file metadata.
- **Processing:** Traverse syntax trees to identify functions, classes, methods, variables, interfaces, imports and exports. Extract signatures, source locations, code bodies, content hashes and cyclomatic complexity. Normalize extracted entities into common data contracts.
- **Output:** Normalized code-symbol collection, import/export references and structural metrics.

#### FR-11 — Semantic Dependency Resolution

**Priority:** P0

The system shall resolve cross-file and mixed JavaScript/TypeScript dependencies between extracted code entities.

- **Input:** Repository source snapshot, normalized symbols, import references and compiler configuration.
- **Processing:** Construct TypeScript compiler programs with appropriate JavaScript support. Resolve module imports, function invocations, symbol references, class inheritance and interface implementation relationships where statically possible.
- **Output:** Resolved semantic relationships containing source and target symbol identifiers and relationship types.

#### FR-12 — Express Route and Middleware Extraction

**Priority:** P1

The system shall identify statically recognizable Express API routes, registered handlers and middleware dependencies.

- **Input:** Parsed source files, resolved symbols and Express framework evidence.
- **Processing:** Detect supported Express route declarations, HTTP methods, router prefixes, handler references and middleware registrations. Associate detected endpoints with their corresponding code symbols.
- **Output:** API endpoint entities, route-handler relationships and middleware dependencies.

#### FR-13 — Dependency Evidence and Resolution Status

**Priority:** P0

The system shall retain source-level evidence for detected dependencies and identify unresolved or ambiguous references.

- **Input:** Extracted dependency references, semantic resolution results and source locations.
- **Processing:** Associate each detected dependency with its originating expression, file location and resolution status. Record unresolved references without generating unsupported dependency relationships.
- **Output:** Dependency evidence records, resolved/inferred/unresolved statuses and semantic analysis diagnostics.

### M04 — Dependency Graph and Repository Explorer

**Description:** This module constructs, stores and retrieves revision-specific dependency graphs and enables repository exploration independently of code changes.

**Technology:** Neo4j, Neo4j JavaScript Driver, TypeScript graph algorithms, React Flow.

#### FR-14 — Dependency Graph Construction

**Priority:** P0

The system shall construct a unified, directed and typed dependency graph from extracted code entities and semantic relationships.

- **Input:** Normalized code symbols, repository structure and resolved dependency relationships.
- **Processing:** Generate graph nodes for files, packages, symbols and supported API endpoints. Create typed edges representing imports, calls, references, inheritance and other supported dependencies. Maintain consistent node identifiers and edge directions.
- **Output:** Unified dependency graph containing nodes, directed edges and associated metadata.

#### FR-15 — Revision-Specific Graph Management

**Priority:** P0

The system shall maintain revision-specific dependency graphs using in-memory processing and Neo4j persistence.

- **Input:** Repository identifier, revision identifier and constructed dependency graph.
- **Processing:** Associate graph entities with the corresponding repository and revision. Maintain in-memory adjacency structures for graph algorithms and persist required repository graphs in Neo4j.
- **Output:** Revision-specific graph reference, persisted graph entities and in-memory graph representation.

#### FR-16 — Independent Repository Indexing

**Priority:** P0

The system shall support repository indexing and exploration without requiring a pull request or code change.

- **Input:** Repository identifier and selected branch or commit SHA.
- **Processing:** Retrieve the selected repository snapshot, discover source files, perform syntax and semantic analysis, construct the dependency graph and store the indexing result.
- **Output:** Indexed repository structure, dependency graph and indexing status.

#### FR-17 — Dependency Graph Exploration

**Priority:** P1

The system shall provide file-level and symbol-level graph exploration with dependency information and structural metrics.

- **Input:** Repository identifier, revision identifier, selected graph entity and requested graph view.
- **Processing:** Retrieve the relevant graph entities, calculate incoming and outgoing dependencies, compute structural metrics and construct a bounded visualization subgraph.
- **Output:** Interactive dependency graph data, entity metadata, dependency lists and structural metrics.

### M05 — Change Detection and Impact Analysis

**Description:** This module identifies changes between repository revisions and determines their potential propagation through the dependency graph.

**Algorithms:** Multi-source BFS, DFS, symbol matching and content hashing.

#### FR-18 — Symbol-Level Change Detection

**Priority:** P0

The system shall identify added, modified and deleted code symbols by comparing base and head revisions.

- **Input:** Base symbol collection, head symbol collection and Git difference information.
- **Processing:** Match corresponding symbols across revisions using qualified names, file locations and available identity information. Compare content hashes and classify detected symbol changes.
- **Output:** Collection of added, modified and deleted symbols with revision references.

#### FR-19 — Structural Change Classification

**Priority:** P0

The system shall classify signature, implementation, import and export changes and extract before-change and after-change code snippets.

- **Input:** Matched symbols, source snapshots and import/export information from both revisions.
- **Processing:** Compare symbol signatures, implementation bodies, complexity values and dependency declarations. Extract relevant source-code snippets for detected changes.
- **Output:** Classified structural changes, complexity differences and before/after code representations.

#### FR-20 — Direct and Transitive Impact Detection

**Priority:** P0

The system shall identify directly and transitively affected entities using reverse dependency traversal across relevant revision graphs.

- **Input:** Changed-symbol collection, base dependency graph, head dependency graph and traversal limits.
- **Processing:** Initialize traversal using changed symbols. Apply multi-source BFS over eligible reverse dependency edges. Use the base graph for deleted symbols, the head graph for added symbols and relevant dependencies from both graphs for modified symbols. Prevent repeated traversal of visited entities.
- **Output:** Directly impacted entities, transitively impacted entities and traversal status.

#### FR-21 — Impact Evidence and Affected Resource Identification

**Priority:** P0

The system shall generate impact distances, dependency evidence paths, affected files and affected backend API endpoints.

- **Input:** Impact traversal results, dependency graph and dependency evidence records.
- **Processing:** Calculate minimum dependency distance, reconstruct representative dependency paths, associate affected symbols with their source files and identify affected API endpoints.
- **Output:** Impact distances, dependency evidence paths, affected-file collection and affected-endpoint collection.

#### FR-22 — Structural Impact and Heuristic Risk Scoring

**Priority:** P0

The system shall calculate deterministic structural impact and heuristic risk scores while reporting analysis limitations.

- **Input:** Changed-symbol metrics, affected-entity metrics, dependency depth, graph connectivity and structural change information.
- **Processing:** Apply predefined scoring rules to quantify structural impact and heuristic risk. Identify contributing factors and record unresolved dependencies or traversal limitations.
- **Output:** Structural impact score, heuristic risk score, contributing factors and analysis limitations.

### M06 — Backend Test Recommendation

**Description:** This module identifies existing backend test files, associates them with source-code dependencies and recommends relevant tests for analyzed changes.

**Supported testing frameworks:** Jest and Vitest.

#### FR-23 — Backend Test Discovery

**Priority:** P0

The system shall discover existing backend test files following supported Jest and Vitest conventions.

- **Input:** Repository file tree, source-file collection and available test configuration.
- **Processing:** Identify test files using supported naming patterns, test directories and statically readable configuration information. Classify discovered files as test entities.
- **Output:** Collection of discovered backend test files and associated metadata.

#### FR-24 — Test-to-Source Dependency Mapping

**Priority:** P0

The system shall associate discovered test files with source files and symbols using imports and resolved dependencies.

- **Input:** Discovered test files, normalized code symbols and dependency graph.
- **Processing:** Analyze test-file imports and statically resolvable references. Identify associated source files and symbols and create test dependency mappings with supporting evidence.
- **Output:** Test-to-source mappings and test dependency relationships.

#### FR-25 — Regression Test Recommendation and Ranking

**Priority:** P0

The system shall recommend and rank relevant backend test files according to detected code changes and dependency impacts.

- **Input:** Changed symbols, impacted entities, test dependency mappings and impact distances.
- **Processing:** Identify tests associated with changed or impacted entities. Assign ranking scores based on dependency proximity, direct associations and available evidence. Remove duplicate recommendations.
- **Output:** Ranked list of recommended test files, recommendation scores and supporting reasons.

### M07 — Machine Learning

**Description:** This module implements a hybrid supervised machine learning pipeline for estimating the defect risk associated with JavaScript and TypeScript backend code changes.

**Technology:** GraphCodeBERT, XGBoost, PCA, SHAP, PyTorch, Hugging Face Transformers, NumPy, Pandas, scikit-learn, FastAPI.

#### FR-26 — Historical Dataset Generation

**Priority:** P0

The system shall generate a labelled historical backend commit dataset using BugsJS evidence, Git history and SZZ-based labelling.

- **Input:** Selected JS/TS backend repositories, historical commits, available BugsJS bug-fix information and SZZ labelling configuration.
- **Processing:** Identify candidate bug-fixing commits, trace modified lines to candidate defect-inducing commits using SZZ and collect comparison commits with sufficient observation history. Associate samples with repository and revision metadata.
- **Output:** Historical commit dataset containing repository identifiers, commit SHAs, parent SHAs and inferred binary defect labels.

#### FR-27 — ML Feature and Code Embedding Extraction

**Priority:** P0

The system shall extract consistent numerical features and pretrained GraphCodeBERT embeddings from historical and live code changes.

- **Input:** Git metrics, AST metrics, dependency graph metrics, historical metrics and before/after source-code snippets.
- **Processing:** Generate the defined 25 numerical features using the core engine. Tokenize changed code snippets, generate GraphCodeBERT embeddings and aggregate before/after embeddings into a change-level representation using consistent preprocessing rules.
- **Output:** Versioned numerical feature vector and change-level code embedding.

#### FR-28 — ML Model Training and Evaluation

**Priority:** P0

The system shall train and evaluate an XGBoost classifier using numerical software metrics and pretrained code embeddings.

- **Input:** Labelled feature dataset, code embeddings, training configuration and model hyperparameters.
- **Processing:** Partition the dataset chronologically, preprocess numerical features, fit dimensionality reduction using training data only, combine numerical features with reduced embeddings and train the XGBoost classifier. Evaluate performance using unseen validation and test samples.
- **Output:** Trained XGBoost model, preprocessing artifacts, feature schema and evaluation results.

#### FR-29 — Defect Risk Prediction

**Priority:** P1

The system shall estimate the defect risk associated with an analyzed code change using the trained model and its versioned preprocessing pipeline.

- **Input:** Numerical feature vector, changed-code snippets, feature-schema version and model version.
- **Processing:** Validate the input schema, generate code embeddings, apply the stored preprocessing and dimensionality-reduction transformations, construct the combined feature vector and perform XGBoost inference.
- **Output:** Defect-risk score, predicted class, risk category, model version and prediction status.

#### FR-30 — Model Explainability and Comparative Evaluation

**Priority:** P1

The system shall explain ML predictions using SHAP and compare hybrid classifier performance against a numerical-feature-only baseline.

- **Input:** Trained models, processed feature vectors, prediction results and held-out evaluation dataset.
- **Processing:** Calculate SHAP feature contributions for individual predictions. Evaluate numerical-only and hybrid models using consistent dataset partitions and classification metrics. Identify the contribution of engineered features and code embeddings.
- **Output:** Prediction-level feature contributions, comparative evaluation metrics and model performance report.

### M08 — AI Explanations

**Description:** This module converts structured analysis results into developer-friendly explanations and regression-test suggestions using the Anthropic Claude API.

**Technology:** Anthropic Claude API, Anthropic Python SDK.

#### FR-31 — AI-Generated Analysis Explanation

**Priority:** P1

The system shall generate natural-language change summaries, dependency impact explanations and ML risk explanations using the Claude API.

- **Input:** Changed symbols, relevant source snippets, dependency evidence paths, impact metrics, ML prediction and SHAP contributions.
- **Processing:** Construct a bounded structured prompt using analysis evidence, submit the request to the Claude API and validate the returned response. Distinguish extracted analysis facts from AI-generated interpretations.
- **Output:** Natural-language change summary, impact explanation, risk explanation and explanation-generation status.

#### FR-32 — AI-Generated Regression Test Suggestions

**Priority:** P1

The system shall generate suggested backend regression-test scenarios using structured analysis evidence.

- **Input:** Changed symbols, affected API endpoints, recommended existing tests, dependency evidence and identified risk factors.
- **Processing:** Construct a structured prompt containing relevant analysis results. Invoke the Claude API to generate suggested test scenarios covering potentially affected behavior and edge cases.
- **Output:** Suggested regression-test scenarios with descriptions and supporting rationale.

### M09 — Application Interface and Orchestration

**Description:** This module exposes the core analysis functionality through a command-line interface, REST API and web dashboard while coordinating asynchronous analysis jobs and report persistence.

**Technology:** Commander.js, Fastify, Redis, BullMQ, PostgreSQL, Drizzle, React, TypeScript, Vite, Tailwind CSS, React Flow.

#### FR-33 — Command-Line Interface

**Priority:** P0

The system shall provide a CLI for repository indexing, local change analysis and structured JSON report generation.

- **Input:** CLI command, local repository path, selected revisions and output-format parameters.
- **Processing:** Validate command arguments, invoke the corresponding core engine pipeline and format the returned repository index or analysis result.
- **Output:** Terminal analysis summary, structured JSON report and command execution status.

#### FR-34 — Asynchronous Analysis and Report Management

**Priority:** P1

The system shall provide asynchronous repository indexing and change analysis through the REST API, including job-status tracking and report persistence.

- **Input:** Authorized API request, repository identifier, selected revision or base/head revisions and requested analysis type.
- **Processing:** Validate the request, create an analysis job and enqueue it using BullMQ. Execute the appropriate core engine pipeline through a worker, invoke intelligence services where applicable, combine results and persist the final report.
- **Output:** Job identifier, execution status, progress information and persisted analysis report.

#### FR-35 — Interactive Analysis Dashboard

**Priority:** P1

The system shall provide a web dashboard for repository exploration, manual pull request analysis, impact visualization, test recommendations, risk predictions and analysis history.

- **Input:** Authenticated user session, repository selection, revision selection, analysis identifier and user interaction parameters.
- **Processing:** Retrieve repository and analysis information through authorized REST APIs, submit indexing or analysis requests, monitor job status and render repository graphs and analysis results using appropriate visual components.
- **Output:** Interactive repository explorer, dependency and impact graphs, analysis reports, recommended tests, risk information, AI explanations and analysis history.

## 2. External Interface Requirements

### 2.1 REST API Interface

The system shall expose RESTful endpoints for authentication, repository management, repository exploration and change analysis.

**Base URL:** `/api/v1`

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
| POST | /internal/explanations/generate | Generate Claude explanations and test suggestions | FR-31, FR-32 |
| GET | /health | Retrieve intelligence service health | Operational |

The intelligence endpoints shall remain private and accessible only to authorized internal application services.

### 2.2 Command-Line Interface

| **Command** | **Description** | **Associated FR** |
| -------------------------------------------------- | ------------------------------------------ | ----------------- |
| changescope init | Initialize local project configuration | FR-33 |
| changescope index --ref HEAD | Index a selected repository revision | FR-16, FR-33 |
| changescope analyze --base main --head HEAD | Analyze differences between revisions | FR-18–FR-25 |
| changescope analyze --base main --head HEAD --json | Generate a structured JSON analysis report | FR-33 |

## 3. Processing Pipelines

### 3.1 Repository Indexing

**Requirements:** FR-05, FR-06, FR-09–FR-17.

```mermaid
flowchart TD
    A[Repository and revision] --> B[Git source snapshot]
    B --> C[Discover JS/TS files and packages]
    C --> D[Select grammar and parse with Tree-sitter]
    D --> E[Normalize symbols and references]
    E --> F[Resolve semantic dependencies]
    F --> G[Construct typed dependency graph]
    G --> H[Persist revision graph in Neo4j]
    H --> I[Repository explorer]
```

### 3.2 Change Analysis

**Requirements:** FR-07, FR-08, FR-18–FR-32.

```mermaid
flowchart TD
    A[Base snapshot and graph] --> C[Git diff and symbol change detection]
    B[Head snapshot and graph] --> C
    C --> D[Reverse dependency traversal and evidence paths]
    D --> E[Test recommendation]
    D --> F[Structural and heuristic scoring]
    D --> G[ML defect risk prediction]
    H[Historical Git metrics] --> G
    E --> I[Structured analysis results]
    F --> I
    G --> I
    I --> J[Claude explanations and test scenarios]
    I --> K[Final analysis report]
    J --> K
```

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
| Training dataset | BugsJS evidence + SZZ-labelled historical backend commits |
| Initial dataset target | 2,000–5,000 commits |
| Model training | Offline |
| Model serving | FastAPI |
| Pretrained encoder training | Frozen encoder initially |

### 4.2 Numerical Feature Specification

The core analysis engine shall generate the following 25 numerical features consistently during historical dataset generation and live inference.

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
    A[Code change] --> B[Core analysis engine]
    A --> C[GraphCodeBERT before/after embeddings]
    B --> D[25 numerical features and validation]
    C --> E[768-dimensional embedding]
    E --> F[PCA: 64 dimensions]
    D --> G[Feature fusion: 89 dimensions]
    F --> G
    G --> H[XGBoost binary classifier]
    H --> I[Defect risk score]
    H --> J[SHAP contributions]
```

The proposed classifier combines 25 numerical features with 64 reduced embedding dimensions, producing an 89-dimensional input vector. The PCA dimensionality is provisional and shall be evaluated during model development.

### 4.4 Model Output Specification

An illustrative ML inference response:

```json
{
    "predictionStatus": "SUCCESS",
    "modelVersion": "1.0.0",
    "featureSchemaVersion": "1.0.0",
    "predictedClass": 1,
    "riskScore": 0.78,
    "riskLevel": "HIGH",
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

The evaluation shall compare the following configurations:

| **Experiment** | **Input features** | **Purpose** |
| -------------- | ------------------------------------------------- | -------------------------------------------- |
| Model A | Git + historical metrics | Traditional defect-prediction baseline |
| Model B | Git + historical + AST + graph metrics | Evaluate custom analysis engine contribution |
| Model C | All numerical features + GraphCodeBERT embeddings | Evaluate hybrid model contribution |

## 5. Non-Functional Requirements

| **ID** | **Category** | **Requirement** |
| ------ | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| NFR-01 | Security | The system shall not execute arbitrary source code or untrusted project scripts during repository analysis. |
| NFR-02 | Confidentiality | The system shall protect GitHub credentials, authenticated sessions and private repository information, including information submitted to external AI services. |
| NFR-03 | Performance | The system shall enforce configurable repository size, analysis duration and graph traversal limits. |
| NFR-04 | Reproducibility | The system shall associate analysis results with commit SHAs, engine versions, feature-schema versions and model versions. |
| NFR-05 | Reliability | The system shall preserve deterministic analysis functionality when ML inference or the Claude API is unavailable. |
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
| M06 | Backend test recommendation | FR-23–25 | 3 | 0 | 3 |
| M07 | Machine learning | FR-26–30 | 3 | 2 | 5 |
| M08 | AI explanations | FR-31–32 | 0 | 2 | 2 |
| M09 | Application interface and orchestration | FR-33–35 | 1 | 2 | 3 |
| **Total** | **9 modules** | **FR-01–35** | **23** | **12** | **35** |

## 7. Assumptions and Constraints

| **ID** | **Assumption or constraint** |
| ------ | ---------------------------------------------------------------------------------------------------------------------- |
| AC-01 | Source-code analysis is restricted to JavaScript and TypeScript backend applications. |
| AC-02 | Express is the only framework receiving dedicated route and middleware analysis in the initial release. |
| AC-03 | JSX, TSX, HTML, CSS and other programming languages are excluded from source-code analysis. |
| AC-04 | Dependency resolution is based on static analysis and may not resolve dynamic runtime relationships. |
| AC-05 | Test recommendation is limited to existing backend test files and does not automatically execute tests. |
| AC-06 | GitHub and Claude integration require valid credentials and network connectivity. |
| AC-07 | ML training depends on the availability of sufficiently representative labelled historical commits. |
| AC-08 | SZZ-generated labels represent inferred defect-inducing changes rather than guaranteed ground truth. |
| AC-09 | RAG, pgvector, automated PR comments, webhook automation and incremental graph indexing are outside the initial scope. |
| AC-10 | Development shall be completed within 10–12 weeks by three student developers. |

## 8. Open Design Decisions

The following require validation during implementation:

- Availability and representativeness of the labelled dataset.
- Exact numerical feature formulas.
- Risk classification thresholds and score calibration.
- PCA dimensionality.

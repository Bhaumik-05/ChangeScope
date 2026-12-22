# Traceability

All 35 functional and 10 non-functional requirements have a design component, a feature and a check. Feature codes refer to the [roadmap](../ROADMAP.md).

| Requirement | Component | Data | Feature | Check |
| --- | --- | --- | --- | --- |
| FR-01 | `AuthService` | `user`, `account`, Redis session | F18 | Sign in and out |
| FR-02 | `RepositoryService`, `GitHubClient` | `repository` | F18 | Connect and disconnect |
| FR-03 | `GitHubClient` | None, read live | F18 | Branches, commits, pull requests |
| FR-04 | `AccessGuard` | Access cache | F18 | A second user gets 404 |
| FR-05 | `RevisionResolver` | Bare clone | F02 | Branch, tag, SHA, invalid reference |
| FR-06 | `FileClassifier` | `SourceFile` | F02 | Misleading folder names |
| FR-07 | `SnapshotReader`, `DiffReader` | Snapshots, diff | F02 | Add, edit, delete, rename |
| FR-08 | `HistoryReader` | History metrics | F12 | Nothing later than the change is used |
| FR-09 | `SourceParser` | Diagnostics | F03 | Six file types, broken file |
| FR-10 | `EntityExtractor` | `Entity` | F03 | Hand-written entity list |
| FR-11 | JS/TS and style resolvers | `Dependency` | F04, F10 | §3.5 alias and `.banner` rows |
| FR-12 | Express, HTTP, MongoDB resolvers | `Dependency` | F11 | §3.5 ambiguous service row |
| FR-13 | All resolvers | `UnresolvedReference` | F04 | Near misses create no link |
| FR-14 | `GraphBuilder` | `RepositoryIndex` | F05 | Direction and type of each link |
| FR-15 | `GraphStore`, two versions | Memory, Neo4j | F05, F17 | Same results from both |
| FR-16 | `IndexingPipeline` | `repository_index` | F05 | Index without a pull request |
| FR-17 | `GraphQueryService`, explorer | Neo4j | F19 | Limits and layer filter |
| FR-18 | `ChangeDetector` | `ChangedEntity` | F06 | Formatting-only edit |
| FR-19 | `ChangeDetector` | Detail kinds | F06 | Signature, route and schema changes |
| FR-20 | `ImpactAnalyzer` | `Impact` | F07 | §3.5 deleted caller row |
| FR-21 | `EvidenceBuilder` | Evidence path | F07 | §3.4 example |
| FR-22 | `RiskScorer` | Scores, factors | F08 | Hand-calculated scores |
| FR-23, FR-24 | `TestDiscoverer`, `TestMapper` | Test mappings | F09 | Client and server tests |
| FR-25 | `TestRanker` | `TestRecommendation` | F09 | Ties, deleted tests, no match |
| FR-26 | `DatasetBuilder` | Dataset files | F13 | 100 labels checked by hand over three categories |
| FR-27 | `FeatureExtractor`, `Encoder` | `FeatureVector` | F12, F14 | 25 hand-calculated values |
| FR-28 | `Trainer`, `Evaluator` | Model files | F14 | Leakage checks |
| FR-29 | `Predictor` | `ml_prediction` | F15 | Server, client and mixed changes, all three statuses |
| FR-30 | `Explainer`, `Evaluator` | Contributions, comparison | F14, F15 | Contributions add up to the output |
| FR-31, FR-32 | M08 components | `ai_explanation` | F16 | No key, over quota, invalid IDs |
| FR-33 | `CliApp` | JSON report | F21 | Commands in §2.2 |
| FR-34 | `JobService`, `JobWorker` | `analysis_job`, `analysis_report` | F17 | Retry creates no duplicate |
| FR-35 | Dashboard | REST | F20 | Every status shown |
| NFR-01 | Git access rules, child process |  | F02, F17 | A hostile fixture runs nothing |
| NFR-02 | `AccessGuard`, `EvidenceSanitizer` |  | F16, F18 | Request contains only allowed fields |
| NFR-03 | Limits | Limitations | F05, F07, F17 | Each limit is triggered |
| NFR-04 | Versions in every result | `analysis_report` | F01, F17 | Contract requires them |
| NFR-05 | Report saved before ML and AI | Statuses | F17 | ML and Gemini switched off |
| NFR-06 | Limitations list | `UnresolvedReference` | F04, F08 | Limits appear in the report |
| NFR-07 | Import rules, CI |  | F01 | A forbidden import fails the build |
| NFR-08 | One `FeatureExtractor` | Schema version | F12, F15 | Same change, same vector |
| NFR-09 | `RepositoryService`, index retention | All stores | F17, F18 | Nothing is left after a disconnect |
| NFR-10 | Shared error type | Error codes | F01, F17 | No secret or internal path in an error |

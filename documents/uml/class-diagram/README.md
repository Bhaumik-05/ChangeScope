# ChangeScope class diagrams

[Software requirements specification v3.0](../../SRS01.md)

Two views: the domain model that the analysis produces, and the components that produce it. The engine is written in TypeScript; the types below stay language-neutral. The SRS defines behaviour, not classes. Field details are in [contracts](../../architecture/contracts.md).

## Domain model

![ChangeScope domain class diagram](ChangeScope-Class-Domain.png)

```mermaid
classDiagram
    direction LR

    class RepositoryIndex {
        +String repositoryId
        +String commitSha
        +String engineVersion
    }
    class SourceFile {
        +String path
        +String packageName
        +String fileType
        +String role
        +String contentHash
    }
    class Entity {
        <<abstract>>
        +String id
        +String key
        +EntityKind kind
        +String qualifiedName
        +Layer layer
        +SourceRange range
        +String contentHash
    }
    class CallableEntity {
        +String signature
        +int cyclomaticComplexity
    }
    class EndpointEntity {
        +String httpMethod
        +String pathTemplate
    }
    class DataAccessEntity {
        +String modelOrCollection
    }
    class StyleEntity {
        +String selector
    }
    class DependencyGraph {
        +String revisionSha
        +outgoing(entityId) List~Dependency~
        +incoming(entityId) List~Dependency~
    }
    class Dependency {
        +DependencyType type
        +ResolutionStatus status
        +String rule
        +SourceRange evidence
    }
    class UnresolvedReference {
        +String expression
        +String reason
        +SourceRange location
    }
    class AnalysisReport {
        +String requestedBaseSha
        +String effectiveBaseSha
        +String headSha
        +String engineVersion
        +float structuralImpactScore
        +float heuristicRiskScore
        +List~String~ entitiesWithoutTests
        +toJson() String
    }
    class ScoreFactor {
        +String score
        +String code
        +float value
        +float contribution
        +float maximum
    }
    class ReportLimitation {
        +String code
        +String message
        +String path
        +SourceRange range
        +List~Revision~ revisions
    }
    class ChangedEntity {
        +String key
        +ChangeKind changeKind
        +String oldRef
        +String newRef
        +String fallbackReason
    }
    class Impact {
        +String revisionSha
        +int distance
        +bool inferred
        +bool truncated
    }
    class EvidencePath {
        +List~Dependency~ steps
    }
    class TestFile {
        +String path
        +String framework
    }
    class TestMapping {
        +SourceRange evidence
        +ResolutionStatus status
    }
    class TestRecommendation {
        +int rank
        +String reason
        +String entityId
    }
    class MlPrediction {
        +PredictionStatus status
        +ChangeCategory category
        +String reason
        +String modelVersion
        +String featureSchemaVersion
        +float riskScore
        +int predictedClass
        +String riskLevel
    }
    class ShapContribution {
        +String feature
        +float value
    }
    class AiExplanation {
        +AiStatus status
        +String model
        +String promptVersion
        +String summary
        +List~String~ evidenceIds
    }
    class TestScenario {
        +String description
        +String rationale
        +List~String~ evidenceIds
    }

    Entity <|-- CallableEntity
    Entity <|-- EndpointEntity
    Entity <|-- DataAccessEntity
    Entity <|-- StyleEntity

    RepositoryIndex "1" *-- "0..*" SourceFile
    RepositoryIndex "1" *-- "1" DependencyGraph
    RepositoryIndex "1" *-- "0..*" UnresolvedReference
    SourceFile "1" *-- "0..*" Entity
    DependencyGraph "1" o-- "0..*" Entity
    DependencyGraph "1" *-- "0..*" Dependency
    Dependency "0..*" --> "1" Entity : source
    Dependency "0..*" --> "1" Entity : target

    AnalysisReport "0..*" --> "2" RepositoryIndex : base and head
    AnalysisReport "1" *-- "0..*" ChangedEntity
    AnalysisReport "1" *-- "0..*" Impact
    AnalysisReport "1" *-- "0..*" TestRecommendation
    AnalysisReport "1" *-- "8" ScoreFactor
    AnalysisReport "1" *-- "0..*" ReportLimitation
    AnalysisReport "1" *-- "0..1" MlPrediction
    AnalysisReport "1" *-- "0..1" AiExplanation
    ChangedEntity "0..*" --> "1..2" Entity : before and after
    Impact "0..*" --> "1" Entity : affected
    Impact "0..*" --> "1..*" ChangedEntity : caused by
    Impact "1" *-- "1" EvidencePath
    TestRecommendation "0..*" --> "1" TestFile
    TestMapping "0..*" --> "1" TestFile
    TestMapping "0..*" --> "1" Entity : exercises
    MlPrediction "1" *-- "0..*" ShapContribution
    AiExplanation "1" *-- "0..*" TestScenario
```

| Enumeration | Values |
| --- | --- |
| `EntityKind` | file, package, function, class, method, variable, interface, type, component, hook, endpoint, schema, model, collection, document, style rule, selector |
| `Layer` | client, server, shared, test, unclassified |
| `DependencyType` | `IMPORTS`, `CALLS`, `REFERENCES`, `RENDERS`, `USES_HOOK`, `LOADS_SCRIPT`, `LOADS_STYLE`, `USES_STYLE`, `REQUESTS`, `HANDLED_BY`, `USES_MIDDLEWARE`, `READS`, `WRITES`, `USES_SCHEMA` |
| `ResolutionStatus` | resolved, inferred |
| `ChangeKind` | added, modified, deleted |
| `ChangeCategory` | `SERVER`, `CLIENT`, `MIXED`, `UNSUPPORTED` |
| `PredictionStatus` | `SUCCESS`, `UNSUPPORTED`, `UNAVAILABLE` |
| `AiStatus` | success, disabled, quota-limited, unavailable |

Unresolved candidates are `UnresolvedReference` objects, not dependencies, so traversal cannot follow them. `TESTS` links are `TestMapping` objects, kept out of impact traversal (SRS §3.3).

## Components

![ChangeScope component class diagram](ChangeScope-Class-Components.png)

```mermaid
classDiagram
    direction LR

    class Runner {
        +index(ref)
        +analyze(base, head)
    }
    class CliApp {
        +init()
        +index(ref)
        +analyze(base, head, json)
    }
    class ApiServer {
        +createJob(request) Job
        +getJob(jobId) Job
        +getReport(analysisId) AnalysisReport
    }
    class AuthService {
        +signIn()
        +signOut()
        +authorize(session, resource) bool
    }
    class GitHubClient {
        +listRepositories(installationId)
        +listRevisions(repositoryId)
    }
    class JobWorker {
        +process(job)
    }
    class IndexingPipeline {
        +run(repository, ref) RepositoryIndex
    }
    class AnalysisPipeline {
        +run(repository, base, head) AnalysisReport
    }
    class GitIngestor {
        +resolveSha(ref) String
        +snapshot(sha) Snapshot
        +diff(baseSha, headSha) Diff
        +history(sha, files) Metrics
    }
    class SourceParser {
        +discover(snapshot) List~SourceFile~
        +extract(file) List~Entity~
    }
    class DependencyResolver {
        <<interface>>
        +resolve(entities) List~Dependency~
    }
    class ModuleResolver
    class FrameworkResolver
    class GraphBuilder {
        +build(entities, dependencies) DependencyGraph
    }
    class GraphStore {
        <<interface>>
        +save(index)
        +load(repositoryId, sha) DependencyGraph
    }
    class InMemoryGraphStore
    class Neo4jGraphStore
    class ChangeDetector {
        +detect(base, head, diff) List~ChangedEntity~
    }
    class ImpactAnalyzer {
        +traverse(base, head, changes) List~Impact~
    }
    class RiskScorer {
        +score(changes, impacts)
    }
    class TestRecommender {
        +discover(index) List~TestFile~
        +rank(impacts) List~TestRecommendation~
    }
    class FeatureExtractor {
        +extract(changes, impacts, metrics) FeatureVector
    }
    class DefectPredictor {
        +predict(features, snippets) MlPrediction
    }
    class ExplanationService {
        +explain(evidence) AiExplanation
    }

    DependencyResolver <|.. ModuleResolver
    DependencyResolver <|.. FrameworkResolver
    GraphStore <|.. InMemoryGraphStore
    GraphStore <|.. Neo4jGraphStore

    CliApp ..> Runner
    Runner ..> IndexingPipeline
    Runner ..> AnalysisPipeline
    ApiServer ..> AuthService
    ApiServer ..> GitHubClient
    ApiServer ..> JobWorker : enqueues
    JobWorker ..> IndexingPipeline
    JobWorker ..> AnalysisPipeline
    JobWorker ..> DefectPredictor
    JobWorker ..> ExplanationService

    IndexingPipeline --> GitIngestor
    IndexingPipeline --> SourceParser
    IndexingPipeline --> "1..*" DependencyResolver
    IndexingPipeline --> GraphBuilder
    IndexingPipeline --> GraphStore

    AnalysisPipeline --> IndexingPipeline
    AnalysisPipeline --> GitIngestor
    AnalysisPipeline --> ChangeDetector
    AnalysisPipeline --> ImpactAnalyzer
    AnalysisPipeline --> RiskScorer
    AnalysisPipeline --> TestRecommender
    AnalysisPipeline --> FeatureExtractor
```

The pipelines form the offline core used by the internal runner and the CLI. `JobWorker` adds ML and Gemini results for hosted analyses, so a failure there leaves the deterministic report intact (NFR-05).

## Requirements covered

| Classes | Requirements |
| --- | --- |
| `AuthService`, `GitHubClient` | FR-01 to FR-04 |
| `GitIngestor` | FR-05, FR-07, FR-08 |
| `SourceParser`, `SourceFile`, `Entity` | FR-06, FR-09, FR-10 |
| `DependencyResolver`, `Dependency`, `UnresolvedReference` | FR-11 to FR-13 |
| `GraphBuilder`, `GraphStore`, `DependencyGraph`, `IndexingPipeline` | FR-14 to FR-16 |
| `ChangeDetector`, `ImpactAnalyzer`, `RiskScorer`, `Impact` | FR-18 to FR-22 |
| `TestRecommender`, `TestMapping` | FR-23 to FR-25 |
| `FeatureExtractor`, `DefectPredictor`, `MlPrediction` | FR-27, FR-29, FR-30 |
| `ExplanationService`, `AiExplanation` | FR-31, FR-32 |
| `CliApp`, `ApiServer`, `JobWorker` | FR-33, FR-34 |

Not shown: graph exploration and dashboard views (FR-17, FR-35) and offline dataset generation and training (FR-26, FR-28).

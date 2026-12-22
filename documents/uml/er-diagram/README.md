# ChangeScope ER diagram

[Software requirements specification v2.1](../../SRS00.md)

This is the data model for the hosted application's PostgreSQL database. Revision graphs live in Neo4j, and `repository_index.graph_ref` points to them; their structure is in the [class diagram](../class-diagram/README.md). Local CLI analysis runs in memory and uses none of these tables.

The SRS names the stores but defines no tables or columns, so **this schema is a proposed design**.

![ChangeScope ER diagram](ChangeScope-ER.png)

```mermaid
erDiagram
    user ||--o{ session : has
    user ||--o{ account : links
    user ||--o{ github_installation : authorizes
    user ||--o{ repository : connects
    github_installation ||--o{ repository : grants
    repository ||--o{ analysis_job : queues
    user ||--o{ analysis_job : requests
    repository ||--o{ repository_index : has
    analysis_job ||--o{ repository_index : builds
    analysis_job ||--o| analysis_report : produces
    repository_index ||--o{ analysis_report : "is base of"
    repository_index ||--o{ analysis_report : "is head of"
    analysis_report ||--o| ml_prediction : has
    analysis_report ||--o| ai_explanation : has

    user {
        text id PK
        text name
        text email UK
        boolean emailVerified
        text image
        timestamp createdAt
        timestamp updatedAt
    }
    session {
        text id PK
        text userId FK
        text token UK
        timestamp expiresAt
        text ipAddress
        text userAgent
    }
    account {
        text id PK
        text userId FK
        text providerId
        text accountId
        text accessToken
        text refreshToken
        timestamp accessTokenExpiresAt
    }
    verification {
        text id PK
        text identifier
        text value
        timestamp expiresAt
    }
    github_installation {
        uuid id PK
        text user_id FK
        bigint installation_id UK
        text account_login
        timestamp created_at
    }
    repository {
        uuid id PK
        text user_id FK
        uuid installation_id FK
        bigint github_repo_id
        text full_name
        text default_branch
        boolean is_private
        boolean external_ai_allowed
        timestamp connected_at
    }
    analysis_job {
        uuid id PK
        uuid repository_id FK
        text requested_by FK
        text type "INDEX or CHANGE"
        text status
        int progress
        text base_sha "null for INDEX"
        text head_sha
        text error_message
        timestamp created_at
        timestamp finished_at
    }
    repository_index {
        uuid id PK
        uuid repository_id FK
        uuid job_id FK
        text commit_sha
        text engine_version
        text graph_ref
        timestamp created_at
    }
    analysis_report {
        uuid id PK
        uuid job_id FK, UK
        uuid base_index_id FK
        uuid head_index_id FK
        int pull_request_number "nullable"
        text engine_version
        float structural_impact_score
        float heuristic_risk_score
        jsonb changed_entities
        jsonb impacts
        jsonb test_recommendations
        jsonb limitations
        timestamp created_at
    }
    ml_prediction {
        uuid id PK
        uuid report_id FK, UK
        text status "SUCCESS, UNSUPPORTED, UNAVAILABLE"
        text reason
        text model_version
        text feature_schema_version
        float risk_score "null unless SUCCESS"
        int predicted_class "null unless SUCCESS"
        text risk_level "null unless SUCCESS"
        text shap_scale
        jsonb features
        jsonb contributions
    }
    ai_explanation {
        uuid id PK
        uuid report_id FK, UK
        text status
        text gemini_model
        text prompt_version
        text summary
        text risk_explanation
        jsonb scenarios
    }
```

## Constraints

- `repository`: unique (`user_id`, `github_repo_id`).
- `repository_index`: unique (`repository_id`, `commit_sha`, `engine_version`). An existing index can be reused, so a job builds zero, one or two.
- `external_ai_allowed` defaults to false for private repositories (NFR-02).
- A missing score is stored as null with a status, never as zero (NFR-05).

## Requirements covered

| Tables | Requirements |
| --- | --- |
| `user`, `session`, `account`, `verification` | FR-01, FR-04 |
| `github_installation`, `repository` | FR-02, FR-04 |
| `analysis_job` | FR-34 |
| `repository_index` | FR-15, FR-16 |
| `analysis_report` | FR-18 to FR-22, FR-25, FR-34, NFR-04 |
| `ml_prediction` | FR-29, FR-30 |
| `ai_explanation` | FR-31, FR-32 |

FR-03 branches, commits and pull requests are read from GitHub on request and are not stored.

## Assumptions to confirm

- The four authentication tables follow Better Auth's default schema. Verify it against the installed version.
- Report details are `jsonb` columns. Separate tables are needed only if they must be queried across reports.
- Each repository connection belongs to one user. The SRS does not say whether users can share a connected repository.
- Job `status` values and the retention period for reports are TBD.
- The ML training dataset (FR-26) is kept in offline files, outside this database.

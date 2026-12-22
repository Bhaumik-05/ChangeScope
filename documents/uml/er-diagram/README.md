# ChangeScope ER diagram

[Software requirements specification v3.0](../../SRS01.md) · [Data design](../../architecture/data-design.md)

This is the data model for the hosted application's PostgreSQL database. Sessions and the job queue live in Redis. Revision graphs live in Neo4j, where every node carries the `repository_index` ID. The engine, runner and CLI use none of these tables.

![ChangeScope ER diagram](ChangeScope-ER.png)

```mermaid
erDiagram
    user ||--o{ account : links
    user ||--o{ repository : connects
    user ||--o{ analysis_job : requests
    repository ||--o{ repository_index : has
    repository ||--o{ analysis_job : queues
    repository ||--o{ analysis_report : has
    analysis_job ||--o| analysis_report : produces
    repository_index ||--o{ analysis_report : "is base of"
    repository_index ||--o{ analysis_report : "is head of"
    analysis_report ||--o| ml_prediction : has
    analysis_report ||--o| ai_explanation : has

    user {
        text id PK
        text name
        text email UK
        boolean email_verified
        text image
        timestamp created_at
        timestamp updated_at
    }
    account {
        text id PK
        text user_id FK
        text provider_id
        text account_id
        text access_token "encrypted"
        text refresh_token "encrypted"
        timestamp access_token_expires_at
    }
    verification {
        text id PK
        text identifier
        text value
        timestamp expires_at
    }
    repository {
        uuid id PK
        text user_id FK
        bigint installation_id
        bigint github_repo_id
        text full_name
        text default_branch
        boolean is_private
        timestamp connected_at
    }
    repository_index {
        uuid id PK
        uuid repository_id FK
        text commit_sha
        text engine_version
        text status "BUILDING, READY, FAILED, EXPIRED"
        int node_count
        int edge_count
        jsonb summary
        timestamp created_at
    }
    analysis_job {
        uuid id PK
        uuid repository_id FK
        text requested_by FK
        text type "INDEX or CHANGE"
        text status "QUEUED, RUNNING, COMPLETED, FAILED"
        text stage
        int progress
        text base_ref "null for INDEX"
        text head_ref
        int pull_number "nullable"
        text error_code
        text error_message
        timestamp created_at
        timestamp finished_at
    }
    analysis_report {
        uuid id PK
        uuid repository_id FK
        uuid job_id FK, UK
        uuid base_index_id FK
        uuid head_index_id FK
        text requested_base_sha
        text effective_base_sha
        text head_sha
        text contract_version
        float structural_score
        float heuristic_score
        jsonb report
        timestamp created_at
    }
    ml_prediction {
        uuid id PK
        uuid report_id FK, UK
        text status "SUCCESS, UNSUPPORTED, UNAVAILABLE"
        text reason
        text change_category
        text model_version
        text feature_schema_version
        float risk_score "null unless SUCCESS"
        int predicted_class "null unless SUCCESS"
        text risk_level "null unless SUCCESS"
        jsonb features
        jsonb contributions
    }
    ai_explanation {
        uuid id PK
        uuid report_id FK, UK
        text status
        text reason
        text gemini_model
        text prompt_version
        text summary
        jsonb scenarios
        jsonb evidence_ids
    }
```

## Constraints

- `repository`: unique (`user_id`, `github_repo_id`).
- `repository_index`: unique (`repository_id`, `commit_sha`, `engine_version`).
- `analysis_report`: one per job, so a retry cannot create a second report.
- A missing score is stored as null with a status, never as zero (NFR-05).
- Deleting a `repository` deletes its indexes, jobs and reports. The application also deletes its graphs and clone (NFR-09).

## Requirements covered

| Tables | Requirements |
| --- | --- |
| `user`, `account`, `verification` | FR-01, FR-04 |
| `repository` | FR-02, FR-04, NFR-09 |
| `repository_index` | FR-15, FR-16 |
| `analysis_job` | FR-34, NFR-10 |
| `analysis_report` | FR-07, FR-18 to FR-25, FR-34, NFR-04 |
| `ml_prediction` | FR-29, FR-30 |
| `ai_explanation` | FR-31, FR-32 |

## Changes since the first version

- `session` moved to Redis.
- `github_installation` removed. Its unique installation ID would have stopped two teammates from connecting the same organization. The ID is now a column of `repository`, and the list is read live from GitHub (FR-02).
- `external_ai_allowed` removed, because Gemini is disabled for private repositories.
- Report parts combined into one validated `report` column.

`user`, `account` and `verification` belong to Better Auth. Generate them with the installed version and correct this diagram if they differ. Better Auth can also keep `verification` in Redis.

# Contracts and communication

All shared data is defined once, as Zod schemas in `packages/contracts`. JSON Schema files generated from them are checked by the Python service, so both languages agree on the same shapes.

## Contracts

| Contract | Made by → used by | Main fields |
| --- | --- | --- |
| `SourceFile` | M02 → M03 | path, package, file type, role, role evidence, content hash, skip reason |
| `Entity` | M03 → M04, M05, M06 | id, key, kind, name, qualified name, layer, package, path, range, signature, exported, complexity, content hash, kind-specific details |
| `Dependency` | M03 → M04 | source ID, target ID, type, status (`resolved` or `inferred`), rule, evidence ranges |
| `UnresolvedReference` | M03 → M04, report | source ID, expression, reason, range, candidate targets |
| `RepositoryIndex` | Indexing → analysis, storage | commit SHA, engine version, files, entities, dependencies, unresolved references, external call count, diagnostics |
| `ChangedEntity` | M05 → M05, M06, M07 | key, change kind, detail kinds, base ID, head ID, ranges, complexity change, fallback reason |
| `Impact` | M05 → M06, report | entity ID, revision, distance, inferred, evidence path, cause |
| `TestRecommendation` | M06 → report | test path, rank, reason, distance, status, entity ID of the best reason |
| `FeatureVector` | Engine → M07 | schema version, 25 values, change category, missing inputs |
| `MlPrediction` | M07 → worker | status, reason, model version, score, class, level, contributions |
| `AiExplanation` | M08 → worker | status, model, prompt version, summary, scenarios, evidence IDs |
| `ScoreFactor` | M06 → report | score (`structural-impact` or `heuristic-risk`), code, measured value, contribution, maximum |
| `ReportLimitation` | Engine → report | code, message, path, range, revisions (`base`, `head` or both; absent when it is about the comparison) |
| `AnalysisReport` | Engine → everyone | requested and effective revisions, versions, all results above, IDs of entities without a known test, scores with factors, limitations |

A missing ML or AI result is a status with a reason, never a zero (NFR-05).

## Entity identity

Every module depends on this rule, so it should be settled first.

- **Key**, the same across revisions: package, path, kind and qualified name. Duplicates in one file get a number in source order.
- **ID**, unique to one revision: commit SHA plus key.
- Example key: `server|server/routes/order.ts|endpoint|POST /api/orders`
- When Git reports a rename, the old path is translated before keys are compared.

## How the parts communicate

| From → to | Method | Notes |
| --- | --- | --- |
| Stage → stage in the engine | Function call with contract data | No shared mutable state |
| Runner or CLI → engine | Function call | Offline; writes JSON |
| Dashboard → API | REST under `/api/v1` | Job progress by polling every 2 s. Live connections are not needed. |
| API → worker | BullMQ job holding only the job ID | PostgreSQL has the details, so a retry never uses old data |
| Worker → engine | Child process | Limits on memory and time; a crash cannot stop the worker |
| Worker → intelligence | HTTP with a shared service token | Private network only; 30 s timeout for ML and 45 s for Gemini |
| Worker → Neo4j | Batched writes | The index is visible only after the last batch |

REST endpoints and errors are listed in SRS §2.1. Version 3.0 adds the optional `revision` parameter.

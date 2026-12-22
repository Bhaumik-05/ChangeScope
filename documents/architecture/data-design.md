# Data design

The ER diagram is in [uml/er-diagram](../uml/er-diagram/README.md).

PostgreSQL holds records, Redis holds sessions and the queue, and Neo4j holds graphs. Large results never live in Redis.

## PostgreSQL

Better Auth owns the first three tables; check their columns against the installed version.

| Table | Main columns | Keys and rules |
| --- | --- | --- |
| `user` | id, name, email, image, timestamps | Unique email |
| `account` | id, user\_id, provider\_id, account\_id, tokens, expiry | References `user`. Tokens are encrypted. |
| `verification` | id, identifier, value, expires\_at | Short-lived. Better Auth can keep these in Redis instead. |
| `repository` | id, user\_id, installation\_id, github\_repo\_id, full\_name, default\_branch, is\_private, connected\_at | References `user`. Unique (user\_id, github\_repo\_id). |
| `repository_index` | id, repository\_id, commit\_sha, engine\_version, status, node\_count, edge\_count, summary, created\_at | References `repository`. Unique (repository\_id, commit\_sha, engine\_version). Status: BUILDING, READY, FAILED, EXPIRED (graph removed, row kept for its reports). |
| `analysis_job` | id, repository\_id, requested\_by, type, status, stage, progress, base\_ref, head\_ref, pull\_number, error\_code, error\_message, timestamps | References `repository` and `user`. Type: INDEX, CHANGE. Status: QUEUED, RUNNING, COMPLETED, FAILED. |
| `analysis_report` | id, repository\_id, job\_id, base\_index\_id, head\_index\_id, requested\_base\_sha, effective\_base\_sha, head\_sha, contract\_version, structural\_score, heuristic\_score, report, created\_at | One per job. `report` is JSONB and validated by the contract. |
| `ml_prediction` | id, report\_id, status, reason, model\_version, feature\_schema\_version, risk\_score, predicted\_class, risk\_level, features, contributions | One per report. The score is empty unless status is SUCCESS. |
| `ai_explanation` | id, report\_id, status, reason, model, prompt\_version, summary, scenarios, evidence\_ids | One per report |

The unique job on `analysis_report` stops a retried job from saving two reports.

## Redis

| Use | Key prefix | Lifetime |
| --- | --- | --- |
| Sessions | `auth:` | Session expiry, 7 days by default |
| Job queue | `bull:` | Completed jobs removed after 24 hours; PostgreSQL keeps the history |
| GitHub access check | `access:` | 10 minutes |

Turn on append-only persistence and set the memory policy to `noeviction`. If Redis data is lost, users sign in again, and jobs left in QUEUED are put back in the queue from PostgreSQL.

## Neo4j nodes

Every node carries `indexId` and `key`, which are unique together. All queries start from an `indexId` that the API has already authorized.

| Label, added to `Entity` | Kinds | Extra properties |
| --- | --- | --- |
| `File` | file, document, stylesheet | fileType, role, contentHash |
| `Package` | package | manifestPath |
| `Symbol` | function, class, method, variable, interface, type, component, hook | signature, exported, complexity |
| `Endpoint` | endpoint | method, pathTemplate |
| `DataAccess` | schema, model, collection | collectionName |
| `Style` | rule, selector | selector |
| `Unresolved`, not an `Entity` |  | expression, reason, range |

Shared properties: kind, name, qualifiedName, layer, package, path, start and end position, contentHash.

## Neo4j relationships

Arrows point from the consumer to what it uses, as in SRS §3.3.

| Type | From → to | Followed for impact |
| --- | --- | --- |
| `IMPORTS` | File → file | Yes |
| `CALLS`, `REFERENCES` | Symbol → symbol | Yes |
| `RENDERS`, `USES_HOOK` | Component → component or hook | Yes |
| `LOADS_SCRIPT`, `LOADS_STYLE`, `USES_STYLE` | Document or component → file or selector | Yes |
| `REQUESTS` | Symbol → endpoint | Yes, always inferred |
| `HANDLED_BY`, `USES_MIDDLEWARE` | Endpoint → symbol | Yes |
| `READS`, `WRITES` | Symbol → model or collection | Yes |
| `USES_SCHEMA` | Model → schema | Yes |
| `TESTS` | Test file → entity | No, only for test ranking |
| `CONTAINS` | Package → file → symbol | No, only for navigation |
| `HAS_UNRESOLVED` | Entity → unresolved | No |

Each relationship stores `status`, `rule` and a list of evidence ranges. `CONTAINS` and `HAS_UNRESOLVED` are storage links and not dependency types.

**Keeping three stores consistent.** Create the index row as BUILDING, write the graph in batches, then mark it READY. Readers use only READY indexes. A failed build deletes everything with its `indexId`.

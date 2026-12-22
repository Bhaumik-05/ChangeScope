# Error handling, security, testing and performance

## Error handling

The rule is to keep every correct result, and to say what is missing. Only errors that make the whole result wrong stop a job.

| Situation | Behaviour | What the user sees |
| --- | --- | --- |
| One file cannot be parsed | Continue without it | A limitation naming the file |
| A link is ambiguous | Do not create it | An unresolved reference with its candidates |
| A size, time or depth limit is reached | Files or depth: continue and mark as truncated. Total time: stop. | A limitation, or a failed job with the reason |
| Revision not found, or access refused | Stop; do not retry | A clear error with a code |
| GitHub, Neo4j or network failure | Retry three times with growing delays | Progress first, then a failed job |
| Engine crash | The child process ends; one retry | A failed job with an error ID |
| ML failure | Save the report without a score | `UNAVAILABLE` with a reason |
| Gemini off, over quota or invalid | Save the report without text | The matching status |

API errors share one shape: `code`, `message`, `requestId` and optional `details`. Asking for another user’s resource returns 404, so its existence is not revealed.

## Security

| Threat | Control | SRS |
| --- | --- | --- |
| Target project runs code | Bare clones, no checkout, no hooks, external diff and text conversion disabled, no package install. JavaScript configuration files are read as text. | NFR-01 |
| Malicious paths or links | Contents are read by Git object ID, never by path on disk. Symbolic links and submodules are skipped. | NFR-01 |
| Input that exhausts resources | Limits below, enforced in the child process | NFR-03 |
| Command injection | Git is called with an argument list and never through a shell. Refs are validated and cannot start with a dash. | NFR-01 |
| Access to another user’s data | One access check in the API for every repository, job and report | FR-04 |
| Stolen tokens | HTTP-only secure cookies, encrypted account tokens, short-lived installation tokens that are never stored or logged | NFR-02 |
| Source code leaks | Reports store ranges and hashes but no source text. The dashboard links to the lines on GitHub. | NFR-02 |
| Data sent to Gemini | Public repositories only. Opaque IDs replace names, and a filter refuses anything outside the allowed fields. | NFR-02 |
| Prompt injection through names | Names are never sent. The response must match a schema and use known evidence IDs. | NFR-05 |
| Direct calls to the intelligence service | Private network and a service token | §2.1 |

Code embedding needs source text, but it stays between the worker and your own Python service. Neither stores nor logs it.

## Testing

| Level | What it proves | Tool |
| --- | --- | --- |
| Fixture tests | Each resolver finds exactly the expected links and creates no extra ones | Vitest |
| Whole-engine tests | Every engine row of SRS §3.5, plus the §3.4 example | Vitest and the internal runner |
| Determinism | Two runs give identical output | Vitest |
| Contract tests | TypeScript and Python accept and reject the same samples | Vitest and pytest |
| Accuracy check | Correct and missed links on two real MERN projects, 100 links checked by hand | Manual, before gate G2 |
| API and storage | Access rules, retries, and equal results from memory and Neo4j | Vitest with Docker Compose |
| ML | Hand-calculated features, no leakage between splits | pytest |
| Dashboard | Every status: missing ML, missing AI, truncated, empty | Vitest with saved reports |
| Full path | Sign in, connect, analyze, view | One manual script per release |

Expected results are written by hand from the source, never copied from engine output.

## Performance and default limits

The limits are listed in SRS §5.1. Measured on 22 December 2026 with two CPU cores, on committed source only:

| Project | Files | Time per revision | Memory |
| --- | --- | --- | --- |
| idurar-erp-crm, latest | 422 | 2 s | 0.25 GB |
| LibreChat, January 2026, without tests | 1,825 | 8 s | 0.5 GB |
| GrowthBook, January 2026, without tests | 1,684 | 11 s | 0.7 GB |
| Overleaf, June 2024, without tests | 2,931 | 15 s | 0.8 GB |
| GrowthBook, latest, with tests | 5,290 | 37 s | 2.1 GB |
| LibreChat, latest, with tests | 9,851 | 106 s | 4.8 GB |

These figures cover reading, parsing and resolving calls. The finished engine does more, so measure again at gate G2.

- Index base and head one after the other, and release the TypeScript program of one before starting the other.
- For the ML dataset, leave out test files and cache parsed files by content hash. 4,000 commits with two revisions at about 8 s each need roughly 18 hours of processing, split over several processes and computers.
- Load each grammar once and reuse it.
- Reuse an index when the commit and engine version match. The base of one commit is often the head of the one before.
- Optimize only what a measurement shows to be slow. Incremental indexing stays out of scope (AC-09).

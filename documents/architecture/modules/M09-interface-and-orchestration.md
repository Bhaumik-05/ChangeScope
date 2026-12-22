# M09 Interface and orchestration

Requirements FR-33–35 · [SRS 3.0](../../SRS01.md) · [Architecture](../README.md)

- **Parts:** `ApiServer`, `JobService`, `JobWorker`, dashboard, `CliApp`
- **Job stages:** queued, fetching, indexing, analyzing, ML, explaining, done. The engine report is saved before the ML stage.
- **Duplicates:** the same repository, revisions and engine version return the running or finished job.
- **Dashboard screens:** sign-in, repositories, revision picker, job progress, report, graph explorer, history.
- **Report screen:** structural impact, heuristic risk and ML are shown apart. Existing tests are kept separate from AI suggestions (FR-35).
- **CLI:** `init`, `index` and `analyze`, with `--json`. It adds argument checks and formatting to the internal runner. It never shows ML or Gemini results, because the endpoints for them are private (§2.1).
- **Exit codes:** 0 success, 1 analysis failed, 2 wrong arguments.

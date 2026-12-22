# M02 Git ingestion

Requirements FR-05–08 · [SRS 3.0](../../SRS01.md) · [Architecture](../README.md)

- **Parts:** `RevisionResolver`, `SnapshotReader`, `FileClassifier`, `DiffReader`, `HistoryReader`
- **Storage:** hosted repositories are full bare clones, because history metrics need all commits. Pull requests from forks are fetched by their pull request reference.
- **Diff:** merge base to head, with rename detection at Git’s default 50% similarity.
- **Roles:** decided from imports and framework use first, then from package dependencies. A folder name is only recorded as a hint (FR-06). With no evidence, the role is `unclassified`.
- **Skipped:** `node_modules`, build output, minified files, files over the size limit, symbolic links and submodules. Each has a reason.

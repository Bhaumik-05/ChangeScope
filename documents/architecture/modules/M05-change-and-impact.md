# M05 Change detection and impact

Requirements FR-18–22 · [SRS 3.0](../../SRS01.md) · [Architecture](../README.md)

- **Parts:** `ChangeDetector`, `ImpactAnalyzer`, `EvidenceBuilder`, `RiskScorer`
- **Matching:** translate renamed paths, then compare keys. Present on one side means added or deleted. A different hash means modified. An unmatched entity stays added or deleted; moves are not guessed.
- **File-level changes:** edits outside any named entity mark the file itself as changed.
- **Styles:** a changed rule marks its selectors as changed.
- **Traversal:** breadth-first from all changed entities at once, against the arrows. Deleted entities start in base, added ones in head, modified ones in both. The two results are merged only afterwards.
- **Evidence:** one shortest path per affected entity and revision. When two are equally short, the path with fewer inferred links wins, then the one that sorts first by ID.

**Scoring** follows SRS §3.6. The weights are kept in one file with a version, and every score lists its factors.

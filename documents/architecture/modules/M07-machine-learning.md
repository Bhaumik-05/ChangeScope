# M07 Machine learning

Requirements FR-26–30 · [SRS 3.0](../../SRS01.md) · [Architecture](../README.md)

- **Parts:** in the engine, `FeatureExtractor`. In Python, `DatasetBuilder`, `Encoder`, `Trainer`, `Evaluator`, `Predictor` and `Explainer`.
- **Repositories:** MERN projects selected by SRS §4.6, starting with LibreChat, GrowthBook, Overleaf, VRMS and idurar-erp-crm.
- **Labels:** follow SRS §4.6. Find fixes from commit messages and linked issues, then trace their changed lines back to the commits that introduced them (SZZ).
- **Sampling:** at least 800 server, 800 client and 400 mixed commits, with no repository above half.
- **Split:** by time inside each repository, 70/15/15, with one whole repository held out.
- **Embedding:** the average difference, after minus before, over changed callables. An added or deleted callable uses zeros for its missing side. PCA to 64 values is fitted on training data only.
- **Eligibility:** the category rule is SRS §4.2 and the validation rule is SRS §4.5. A published model lists its validated categories, and `Predictor` reads that list.
- **Per-category results:** every metric is reported for server, client and mixed changes separately. One model is trained on all three.
- **Evidence:** Models A, B and C on identical splits (§4.5), next to a trivial baseline.
- **Code snippets** travel with the request and are never stored.

**Feature definitions** are in SRS §4.2. `FeatureExtractor` in the engine is their only implementation.

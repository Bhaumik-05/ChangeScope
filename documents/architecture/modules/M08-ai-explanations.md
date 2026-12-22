# M08 AI explanations

Requirements FR-31–32 · [SRS 3.0](../../SRS01.md) · [Architecture](../README.md)

- **Parts:** `EvidenceSanitizer`, `GeminiClient`, `ResponseValidator`
- **One request** covers both the summary and the test scenarios (FR-31, FR-32). It contains only change kinds, opaque IDs, layers, link types, distances, scores and limitations.
- **Names:** Gemini writes about IDs. The dashboard replaces them with real names, so no name leaves the system.
- **Validation:** wrong format or unknown evidence IDs are discarded. If nothing valid remains, the status is unavailable. There is one retry for network errors and none for quota errors.
- **Settings:** the key and model name come from server configuration (`GEMINI_API_KEY`, `GEMINI_MODEL`).

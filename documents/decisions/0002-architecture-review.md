# 0002 — Architecture review

**Status:** Accepted by the team on 22 December 2026

The team accepted the architecture proposal with one change, C4. SRS 3.0 §9 lists the effect on each requirement.

| # | Decision | Result |
| --- | --- | --- |
| D1 | Engine language | TypeScript for M02–M06, Python for M07 and M08 ([0001](0001-engine-language-and-parsers.md)) |
| D2 | Base of a comparison | Merge base, as in a pull request |
| D3 | FR-12 | Built in the engine phase and raised to P0 |
| D4 | CLI order | Last. An internal runner exercises the engine until then. |
| D5 | RTK Query | Reported as a limitation. Demo projects use fetch or Axios. |
| D6 | ML scope | **Changed by the team:** server, client and mixed changes in the first version |
| D7 | Gemini for private repositories | Disabled in this version |
| D8 | Scoring rules and feature formulas | Accepted as starting values (SRS §3.6 and §4.2) |
| D9 | Disconnecting a repository | Deletes its clone, graphs, jobs and reports |

## Why D6 was changed

The proposal limited ML to server changes because BugsJS contains only server-side projects. The team wants the whole MERN stack covered from the start, so BugsJS is no longer a source.

A survey of five MERN repositories supports this: 8,907 server, 8,798 client and 3,322 mixed commits (SRS §4.6). Two costs follow:

- These repositories are larger than BugsJS projects, so building the dataset takes many hours. It must run in parallel and be resumable.
- Labels come only from SZZ, so 100 of them are checked by hand.

If one category fails the validation rule in SRS §4.5, the product returns `UNSUPPORTED` for it and the evaluation report says so.

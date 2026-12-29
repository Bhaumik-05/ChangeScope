# F06 — Follow-ups

Found by verification on 2026-12-29. It is not a failure of an F06 acceptance criterion.

## For the team

- **Agree when `ENGINE_VERSION` is raised, before indexes are stored or reused (NFR-04).** The same
  revisions and engine version must give an identical report, and `quality.md` reuses an index when
  the commit and the engine version match. The F03 repair `aade6bb` (PR #44) changed the content
  hash of code such as `return (a?.b)`, while the version stayed `0.1.0`. Nothing stores an index
  yet, so nothing is wrong today. Later, an index stored before such a repair would be compared with
  one made after it, and unedited code would be reported as modified.

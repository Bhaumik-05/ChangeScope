---
name: cs-verify
description: Check a built ChangeScope feature against every acceptance criterion in its spec. Step 4 of the feature workflow.
argument-hint: "[feature ID, e.g. F02]"
disable-model-invocation: true
---

Verify feature **$0**, once. If its status is already Verified, do not verify it again unless I ask.

1. Run the full checks and keep the output.
2. For each acceptance criterion, find the test that proves it and read the test. A test that would still pass if the behaviour broke does not count.
3. Run the feature for real on `fixtures/mern-orders`, through the CLI, API or UI, whichever exists.
4. Run these agents on the diff from `main`, in parallel:
   - `spec-reviewer`, always
   - `engine-auditor`, if `packages/engine` changed
   - `ml-auditor`, if ML code, features or datasets changed
5. Reproduce each serious finding before you report it.
6. Report a table: criterion, Pass / Fail / Not proven, evidence. Then list the confirmed findings, worst first.
7. Fix the confirmed findings in one round, worst first, each with a test. If a fix needs a change to the spec, the SRS or `packages/contracts`, do not make it; record it as a follow-up.
8. Run the full checks once and recheck only the affected criteria. Do not run the agents again or start a second round.
9. Write everything still open to the feature's `follow-ups.md`: criterion or finding, effect, how to reproduce it, suggested fix.

Then give me the updated table and what is still open. An unmet criterion stays Fail or Not proven; never call it Pass.

Set the spec status to Verified when the round is done, the full checks pass and every open item is in `follow-ups.md`. Exception: if an open item breaks a rule under "Constraints that are easy to break" in `CLAUDE.md`, stop and ask me.

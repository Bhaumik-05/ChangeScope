---
name: cs-verify
description: Check a built ChangeScope feature against every acceptance criterion in its spec. Step 4 of the feature workflow.
argument-hint: "[feature ID, e.g. F02]"
disable-model-invocation: true
---

Verify feature **$0**. Report problems; do not fix them until I agree.

1. Run the full checks and keep the output.
2. For each acceptance criterion, find the test that proves it and read the test. A test that would still pass if the behaviour broke does not count.
3. Run the feature for real on `fixtures/mern-orders`, through the CLI, API or UI, whichever exists.
4. Run these agents on the diff from `main`, in parallel:
   - `spec-reviewer`, always
   - `engine-auditor`, if `packages/engine` changed
   - `ml-auditor`, if ML code, features or datasets changed
5. Reproduce each serious finding before you report it.

Give me a table: criterion, Pass / Fail / Not proven, evidence. Then list the confirmed findings, worst first. Set the spec status to Verified only if every criterion passes.

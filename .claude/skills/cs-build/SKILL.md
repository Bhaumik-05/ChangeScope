---
name: cs-build
description: Implement the next task of a planned ChangeScope feature, test first. Step 3 of the feature workflow.
argument-hint: "[feature ID] [task ID, optional]"
disable-model-invocation: true
---

Build one task of feature **$0**. Arguments: $ARGUMENTS. If they name no task, take the first unchecked task in its `plan.md`.

1. Read `spec.md` and `plan.md`. If the spec status is not Planned or Building, stop. The `spec-gate` hook blocks product code in every other state; never work around it. If the current branch is `main`, create `<git user's first name>/<feature folder name>`.
2. Write the test for the task and run it. It must fail for the right reason. For M03–M06, use the `analysis-fixture` skill. For M07, use `ml-experiment`.
3. Write the least code that makes it pass.
4. Run `pnpm check`, or the Python checks for `services/intelligence`. Fix the cause of a failure. Never weaken a test or an expected result to get a pass.
5. If the spec or plan turns out to be wrong, stop and show me the conflict before going further.
6. Tick the task, set the spec status to Building, and commit with the repository's prefixes, for example `[ADD] F02 T3 rename detection`.

Do this one task only. Report the test you added, the output of the checks, and the next task.

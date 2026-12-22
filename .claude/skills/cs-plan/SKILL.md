---
name: cs-plan
description: Turn an approved ChangeScope feature spec into a technical plan and ordered tasks. Step 2 of the feature workflow.
argument-hint: "[feature ID, e.g. F02]"
disable-model-invocation: true
---

Plan feature **$0**. Do not write product code.

1. Read its `spec.md`. If the status is not Approved or a BLOCKING question is open, stop and tell me.
2. Read the existing code it touches and reuse what is there.
3. For anything uncertain, such as a library behaving as assumed, run a throwaway experiment outside the repository and record the result.
4. Write `plan.md` next to the spec from `documents/specs/_template/plan.md`. Order tasks so that something runs end to end as early as possible. Each task is one commit, names its test, and lists the acceptance criteria it covers. Every criterion must be covered.
5. If the plan needs a change in `packages/contracts`, make it the first task and flag it, because other features depend on it.
6. A choice that is costly to reverse goes in `documents/decisions/` as the next numbered file, status Proposed.

Show me the approach, the task list and the riskiest assumption. I approve it with `/cs-approve`, which unlocks the code.

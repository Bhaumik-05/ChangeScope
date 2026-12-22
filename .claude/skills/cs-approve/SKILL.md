---
name: cs-approve
description: Record human approval of a ChangeScope feature's spec or plan. Only a developer can start this.
argument-hint: "[feature ID, e.g. F02]"
disable-model-invocation: true
---

Record approval for feature **$0**. I am approving by typing this command.

1. Read the feature's `spec.md`, and `plan.md` if it exists.
2. Refuse if a BLOCKING question is open, if an FR of the feature has no acceptance criterion, or if a plan leaves a criterion uncovered. Say what is missing and change nothing.
3. Otherwise move the status one step only:
   - Draft → Approved, which allows planning
   - Approved with a complete `plan.md` → Planned, which unlocks the code
4. Add a line under the status: `Approved: <spec or plan>, <git user name>, <date>`. If the git user is also the last author of the spec, remind me that a teammate should approve it, and ask whether to go on.
5. Commit only that change and name the next command.

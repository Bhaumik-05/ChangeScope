---
name: cs-spec
description: Write or revise the spec for one ChangeScope feature from the SRS. Step 1 of the feature workflow.
argument-hint: "[feature ID, e.g. F02]"
disable-model-invocation: true
---

Write the spec for feature **$0**. Do not write code.

1. Read the feature's row in `documents/ROADMAP.md`, its FRs in `documents/SRS01.md`, and SRS §3.3, §3.5 and §5 where they apply. Read the module's file in `documents/architecture/modules/`, `documents/architecture/contracts.md`, any related decision, and the specs of features it depends on.
2. If a dependency is not Shipped, or a decision it needs is open, say so first.
3. List what the SRS leaves undefined for this feature. Ask me about anything that changes behaviour, a few questions at a time, with a recommended answer. Do not fill gaps silently.
4. Create `documents/specs/<ID>-<short-name>/spec.md` from `documents/specs/_template/spec.md`. For an existing spec, revise it and keep the acceptance criterion numbers.
5. Every FR assigned to the feature needs at least one acceptance criterion. Copy any matching row of SRS §3.5 in as one. Include a case that must *not* produce a result, and what is reported when the input is incomplete.
6. Use the `spec-reviewer` agent on the spec, fix what is valid, and show me what you rejected and why.

Finish with the open questions. Leave the status as Draft. A teammate approves it with `/cs-approve`.

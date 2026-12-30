---
name: cs-ship
description: Open the pull request for a verified ChangeScope feature. Step 5 of the feature workflow.
argument-hint: "[feature ID, e.g. F02]"
disable-model-invocation: true
---

Ship feature **$0**.

1. Stop if the spec status is not Verified, the branch is `main`, or there are uncommitted changes.
2. Bring in the latest `main`, resolve conflicts, and run only the full checks, not a new verification.
3. Update `CLAUDE.md` if commands, layout or a decision changed, and `README.md` if a user would notice the feature.
4. Set the spec status to Shipped and commit. It reaches `main` only when the pull request merges.
5. Show me the pull request title and body: what it does, FRs covered, each acceptance criterion with its test, every unmet criterion and open follow-up, and known limitations. After I approve, push and open it to `main` with `gh`, or give me the text if `gh` is not available.

Never merge it yourself. A teammate reviews and merges.

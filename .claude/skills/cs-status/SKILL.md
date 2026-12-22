---
name: cs-status
description: Show where every ChangeScope feature stands and what to do next. Use when asked about project progress, the current gate or the next task.
---

Report progress. Change nothing.

1. Read the features, schedule and gates in `documents/ROADMAP.md`.
2. Read the status line of every `documents/specs/F*/spec.md` and count ticked tasks in each `plan.md`. A feature without a folder is Not started.
3. Look at recent commits on `main` and on remote branches. Where a file says one thing and Git another, report the mismatch.

Show a table of features with status, tasks done and what blocks each one. Then give the current gate and what it still needs, the features that can start now, and one recommended next command.

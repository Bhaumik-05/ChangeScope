"""The lines of the parent that a change removed or changed."""

import re

from cs_intelligence.dataset.git import Git
from cs_intelligence.dataset.history import Change

_REGULAR = {"100644", "100755"}
# `@@ -start[,count] +start[,count] @@`, where a count of 1 is left out.
_HUNK = re.compile(rb"^@@ -(\d+)(?:,(\d+))? ", re.MULTILINE)


def removed_lines(git: Git, change: Change) -> set[int] | None:
    """Line numbers in the old file, or `None` for every line of a deleted file."""
    if change.old_mode not in _REGULAR:
        return set()
    if change.status == "D":
        return None
    if change.new_mode not in _REGULAR or change.old_blob == change.new_blob:
        return set()
    diff = git.run(
        "diff",
        "--unified=0",
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
        "--no-indent-heuristic",
        change.old_blob,
        change.new_blob,
    )
    lines: set[int] = set()
    for start, count in _HUNK.findall(diff):
        lines.update(range(int(start), int(start) + int(count or 1)))
    return lines

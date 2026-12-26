"""SZZ: trace each fix to the commits that wrote the lines it removed, and label every commit."""

import json
from collections.abc import Iterable
from pathlib import Path
from typing import Any

from cs_intelligence.dataset.blame import blame
from cs_intelligence.dataset.config import Repository
from cs_intelligence.dataset.git import Git
from cs_intelligence.dataset.history import Commit, read_history
from cs_intelligence.dataset.lines import removed_lines
from cs_intelligence.dataset.rules import has_fix_word


def label_rows(
    git: Git, repository: Repository, fix_words: tuple[str, ...]
) -> list[dict[str, Any]]:
    commits = read_history(git, repository.head)
    fixes_of: dict[str, set[str]] = {}
    for commit in commits:
        if len(commit.parents) == 1 and has_fix_word(commit.message, fix_words):
            for inducing in _inducing(git, commit):
                fixes_of.setdefault(inducing, set()).add(commit.sha)

    rows = []
    for commit in commits:
        if len(commit.parents) != 1:
            continue
        fixes = sorted(fixes_of.get(commit.sha, ()))
        rows.append(
            {
                "repository": repository.name,
                "parent_sha": commit.parents[0],
                "head_sha": commit.sha,
                "label": 1 if fixes else 0,
                "fix_shas": fixes,
                "label_source": ["message"] * len(fixes),  # one for each fix, in the same order
            }
        )
    return rows


def _inducing(git: Git, fix: Commit) -> set[str]:
    found: set[str] = set()
    for change in fix.changes:
        lines = removed_lines(git, change)
        if lines == set():
            continue
        written_by = blame(git, fix.parents[0], change.old_path)
        found.update(sha for line, sha in written_by.items() if lines is None or line in lines)
    return found


def write_labels(path: Path, rows: Iterable[dict[str, Any]]) -> None:
    """One JSON object a line, sorted by repository and SHA, with LF on every system."""
    ordered = sorted(rows, key=lambda row: (row["repository"], row["head_sha"]))
    text = "".join(f"{json.dumps(row, sort_keys=True, separators=(',', ':'))}\n" for row in ordered)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(text.encode())

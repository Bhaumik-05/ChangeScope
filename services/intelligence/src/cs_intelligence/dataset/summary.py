"""Counts and class balance of each repository, with every excluded commit counted by reason."""

import json
from collections import Counter
from collections.abc import Iterable
from pathlib import Path
from typing import Any

from cs_intelligence.dataset.rules import EXCLUSIONS

NOTES = (
    "Labels are estimates made by SZZ.",
    (
        "A label of 0 means that no fix was traced to the commit, not that the commit has no defect. "
        "A fix can be missed, so a commit that introduced a bug can be labelled 0."
    ),
    (
        "A line moved in a block of fewer than 40 letters and digits is traced to the commit "
        "that moved it, not to the one that wrote it."
    ),
)


def repository_summary(
    repository: str,
    labels: Iterable[int],
    *,
    fixes: int,
    fixes_only_adding_lines: int,
    excluded: Counter[str],
    inducing_excluded: Counter[str],
    blame_failed: list[dict[str, str]],
    dropped_listed_commits: int,
    issue_unknown: int,
) -> dict[str, Any]:
    """`excluded` counts commits without a row; `inducing_excluded` those a fix was traced to."""
    labels = list(labels)
    eligible, inducing = len(labels), sum(labels)
    return {
        "repository": repository,
        "eligible": eligible,
        "fixes": fixes,
        "fixes_only_adding_lines": fixes_only_adding_lines,
        "defect_inducing": inducing,
        "clean": eligible - inducing,
        "class_balance": round(inducing / eligible, 4) if eligible else None,
        "excluded": {reason: excluded[reason] for reason in EXCLUSIONS},
        "inducing_excluded": {reason: inducing_excluded[reason] for reason in EXCLUSIONS},
        "blame_failures": len(blame_failed),
        "blame_failed": sorted(blame_failed, key=lambda f: (f["fix_sha"], f["path"])),
        "dropped_listed_commits": dropped_listed_commits,
        "issue_unknown": issue_unknown,
    }


def failed_summary(repository: str, error: str, details: dict[str, Any]) -> dict[str, Any]:
    """A repository that could not be labelled has its error code and no counts."""
    return {"repository": repository, "error": error, **details}


def rejected_summary(repository: str, failed_conditions: list[str]) -> dict[str, Any]:
    """A repository that is not accepted has the conditions it fails and no counts."""
    return {"repository": repository, "rejected": failed_conditions}


def write_summary(path: Path, repositories: list[dict[str, Any]]) -> None:
    ordered = sorted(repositories, key=lambda summary: summary["repository"])
    summary = {"notes": list(NOTES), "repositories": ordered}
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(f"{json.dumps(summary, sort_keys=True, indent=2)}\n".encode())

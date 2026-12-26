"""SZZ: trace each fix to the commits that wrote the lines it removed, and label every commit."""

import hashlib
import json
from collections import Counter
from collections.abc import Iterable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from cs_intelligence.dataset.blame import blame
from cs_intelligence.dataset.config import Config, Repository
from cs_intelligence.dataset.git import Git
from cs_intelligence.dataset.history import Commit, read_history
from cs_intelligence.dataset.lines import diff_file
from cs_intelligence.dataset.rules import exclusion, file_types, is_fix_candidate
from cs_intelligence.dataset.summary import repository_summary

# Raise this when a change to the code can change a label.
_RULES = 1


def label_repository(
    git: Git, repository: Repository, config: Config
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """The rows of the eligible commits, and the repository's part of the summary."""
    commits = read_history(git, repository.head)
    fixes = [commit for commit in commits if is_fix_candidate(commit, config.fix_words)]
    fixes_of: dict[str, set[str]] = {}
    only_adding = 0
    for fix in fixes:
        traced_to, only_added = _trace(git, fix)
        only_adding += only_added
        for inducing in traced_to:
            fixes_of.setdefault(inducing, set()).add(fix.sha)

    version = _rule_version(config)
    rows: list[dict[str, Any]] = []
    excluded: Counter[str] = Counter()
    inducing_excluded: Counter[str] = Counter()
    for commit in commits:
        traced = sorted(fixes_of.get(commit.sha, ()))
        reason = exclusion(commit, config.cut_off)
        if reason is not None:
            excluded[reason] += 1
            if traced:
                inducing_excluded[reason] += 1
            continue
        rows.append(
            {
                "repository": repository.name,
                "parent_sha": commit.parents[0],
                "head_sha": commit.sha,
                "commit_time": datetime.fromtimestamp(commit.time, UTC).strftime(
                    "%Y-%m-%dT%H:%M:%SZ"
                ),
                "file_types": file_types(commit),
                "label": 1 if traced else 0,
                "fix_shas": traced,
                "label_source": ["message"] * len(traced),  # one for each fix, in the same order
                "label_rule_version": version,
            }
        )
    summary = repository_summary(
        repository.name,
        (row["label"] for row in rows),
        len(fixes),
        only_adding,
        excluded,
        inducing_excluded,
    )
    return rows, summary


def _rule_version(config: Config) -> str:
    """The version of the rules, and a digest of the configured values that change a label."""
    values = json.dumps({"fix_words": sorted(config.fix_words)}, separators=(",", ":"))
    return f"{_RULES}-{hashlib.sha256(values.encode()).hexdigest()[:12]}"


def _trace(git: Git, fix: Commit) -> tuple[set[str], bool]:
    """The commits that wrote the fixed lines, and whether the fix only added lines."""
    found: set[str] = set()
    removed = added = False
    for change in fix.changes:
        diff = diff_file(git, change)
        removed |= diff.removed
        added |= diff.added
        if diff.blame:
            written_by = blame(git, fix.parents[0], change.old_path)
            found.update(sha for line, sha in written_by.items() if line in diff.blame)
    return found, added and not removed


def write_labels(path: Path, rows: Iterable[dict[str, Any]]) -> None:
    """One JSON object a line, sorted by repository and SHA, with LF on every system."""
    ordered = sorted(rows, key=lambda row: (row["repository"], row["head_sha"]))
    text = "".join(f"{json.dumps(row, sort_keys=True, separators=(',', ':'))}\n" for row in ordered)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(text.encode())

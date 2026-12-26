"""SZZ: trace each fix to the commits that wrote the lines it removed, and label every commit."""

import hashlib
import json
import tempfile
from collections import Counter
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from cs_intelligence.dataset.blame import blame, ignored_revisions
from cs_intelligence.dataset.config import Config, Repository
from cs_intelligence.dataset.git import Git, GitError
from cs_intelligence.dataset.github import GitHub, Issue
from cs_intelligence.dataset.history import Commit, read_history
from cs_intelligence.dataset.lines import diff_file
from cs_intelligence.dataset.repositories import check_clone, rejections
from cs_intelligence.dataset.rules import (
    can_be_fix,
    closing_references,
    exclusion,
    file_types,
    has_fix_word,
    is_bug_label,
)
from cs_intelligence.dataset.summary import rejected_summary, repository_summary

# Raise this when a change to the code can change a label.
_RULES = 1


def label_repository(
    git: Git,
    repository: Repository,
    config: Config,
    connect: Callable[[], GitHub],
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """The rows of the eligible commits, and the repository's part of the summary.

    A rejected repository has no rows. One that cannot be read raises `RepositoryError`.
    """
    check_clone(git, repository.head)
    commits = read_history(git, repository.head)
    failed_conditions = rejections(git, repository.head, repository.licence, commits)
    if failed_conditions:
        return [], rejected_summary(repository.name, failed_conditions)
    ignored = ignored_revisions(git, repository.head, repository.ignore_revs)
    # GitHub is asked only about a repository that is read and accepted.
    fixes = _fixes(commits, config, connect())
    times = {commit.sha: commit.time for commit in commits}
    fixes_of: dict[str, dict[str, str]] = {}
    only_adding = dropped = 0
    failed: list[dict[str, str]] = []
    with tempfile.TemporaryDirectory() as folder:
        ignore_file = Path(folder) / "ignore-revs"
        ignore_file.write_bytes("".join(f"{sha}\n" for sha in sorted(ignored)).encode())
        for fix, source, issue_created in fixes:
            trace = _trace(git, fix, ignore_file)
            only_adding += trace.only_added
            failed += [{"fix_sha": fix.sha, "path": path} for path in trace.failed]
            # Blame still names a listed commit for a line that commit itself added.
            dropped += len(trace.commits & ignored)
            for inducing in trace.commits - ignored:
                # A commit made after the bug was reported cannot have brought it.
                if issue_created is None or times[inducing] <= issue_created:
                    fixes_of.setdefault(inducing, {})[fix.sha] = source

    version = _rule_version(config, ignored)
    rows: list[dict[str, Any]] = []
    excluded: Counter[str] = Counter()
    inducing_excluded: Counter[str] = Counter()
    for commit in commits:
        traced = sorted(fixes_of.get(commit.sha, {}).items())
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
                "fix_shas": [sha for sha, _ in traced],
                "label_source": [source for _, source in traced],  # in the order of fix_shas
                "label_rule_version": version,
            }
        )
    summary = repository_summary(
        repository.name,
        (row["label"] for row in rows),
        fixes=len(fixes),
        fixes_only_adding_lines=only_adding,
        excluded=excluded,
        inducing_excluded=inducing_excluded,
        blame_failed=failed,
        dropped_listed_commits=dropped,
    )
    return rows, summary


def _fixes(
    commits: list[Commit], config: Config, github: GitHub
) -> list[tuple[Commit, str, float | None]]:
    """Each fix, how it was found, and when the first bug issue it closes was created."""
    issues: dict[int, Issue] = github.issues()
    links = github.closing_links(commits)
    fixes = []
    for commit in commits:
        if not can_be_fix(commit):
            continue
        closed = closing_references(commit.message, github.names) | links.get(commit.sha, set())
        # A number that is no issue here is a pull request, or an issue deleted or moved.
        reported = [
            issues[number].created
            for number in closed & issues.keys()
            if any(
                is_bug_label(label, config.bug_words, config.not_bug_labels)
                for label in issues[number].labels
            )
        ]
        by_message = has_fix_word(commit.message, config.fix_words)
        if by_message or reported:
            source = "both" if by_message and reported else "message" if by_message else "issue"
            fixes.append((commit, source, min(reported, default=None)))
    return fixes


def _rule_version(config: Config, ignored: frozenset[str]) -> str:
    """The version of the rules, and a digest of the listed values that change a label."""
    values = {
        "fix_words": sorted(config.fix_words),
        "bug_words": sorted(config.bug_words),
        "not_bug_labels": sorted(config.not_bug_labels),
        "ignore_revs": sorted(ignored),
    }
    listed = json.dumps(values, separators=(",", ":"))
    return f"{_RULES}-{hashlib.sha256(listed.encode()).hexdigest()[:12]}"


@dataclass(frozen=True)
class _Trace:
    commits: set[str]
    """The commits that wrote the fixed lines."""
    only_added: bool
    failed: list[str]
    """The paths that could not be blamed."""


def _trace(git: Git, fix: Commit, ignore_file: Path) -> _Trace:
    found: set[str] = set()
    failed: list[str] = []
    removed = added = False
    for change in fix.changes:
        diff = diff_file(git, change)
        removed |= diff.removed
        added |= diff.added
        if not diff.blame:
            continue
        try:
            written_by = blame(git, fix.parents[0], change.old_path, ignore_file)
        except GitError:
            failed.append(change.old_path)
            continue
        found.update(sha for line, sha in written_by.items() if line in diff.blame)
    return _Trace(found, added and not removed, sorted(failed))


def write_labels(path: Path, rows: Iterable[dict[str, Any]]) -> None:
    """One JSON object a line, sorted by repository and SHA, with LF on every system."""
    ordered = sorted(rows, key=lambda row: (row["repository"], row["head_sha"]))
    text = "".join(f"{json.dumps(row, sort_keys=True, separators=(',', ':'))}\n" for row in ordered)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(text.encode())

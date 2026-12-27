"""Which commits count, decided from their history alone."""

import re
from datetime import datetime, timedelta
from fnmatch import fnmatchcase
from pathlib import PurePosixPath

from cs_intelligence.dataset.history import Change, Commit

DEFAULT_FIX_WORDS = ("fix", "fixes", "fixed", "bug", "bugs", "bugfix", "hotfix")
DEFAULT_BUG_WORDS = ("bug", "bugs")
DEFAULT_NOT_BUG_LABELS = ("not a bug",)

# GitHub's closing keywords, then `#7`, `GH-7`, `owner/name#7` or the issue's address.
_CLOSING = re.compile(
    r"\b(?:close[sd]?|fix(?:es|ed)?|resolve[sd]?)\b:?\s+"
    r"(?:(?:https://github\.com/)?(?P<repository>[\w.-]+/[\w.-]+)(?:\#|/issues/)|\#|GH-)"
    r"(?P<number>\d+)\b",
    re.IGNORECASE,
)

_CODE = {".js", ".ts", ".jsx", ".tsx"}
_SUPPORTED = _CODE | {".html", ".css"}
_TEST_FOLDERS = {"__tests__", "__mocks__", "test", "tests", "e2e", "cypress"}
_GENERATED_FOLDERS = {"node_modules", "dist", "build", "out", "coverage", ".next"}

_MAX_SUPPORTED_FILES = 50
_MIN_AGE = timedelta(days=180)

# The reasons a commit gets no row, in the order they are checked: a commit is counted once.
EXCLUSIONS = ("MERGE_COMMIT", "ROOT_COMMIT", "NO_CODE_FILE", "TOO_MANY_FILES", "TOO_YOUNG")


def has_fix_word(message: str, words: tuple[str, ...]) -> bool:
    """Whether the message holds one of the words as a whole word, in any case."""
    if not words:
        return False
    pattern = rf"\b(?:{'|'.join(map(re.escape, words))})\b"
    return re.search(pattern, message, re.IGNORECASE) is not None


def is_test(path: str) -> bool:
    file = PurePosixPath(path)
    named = fnmatchcase(file.name, "*.test.*") or fnmatchcase(file.name, "*.spec.*")
    return named or not _TEST_FOLDERS.isdisjoint(file.parts[:-1])


def is_generated(path: str) -> bool:
    file = PurePosixPath(path)
    minified = file.name.endswith((".min.js", ".min.css"))
    return minified or not _GENERATED_FOLDERS.isdisjoint(file.parts[:-1])


def counts_for_szz(path: str) -> bool:
    """Whether a removed line of this file can point to the commit that brought a bug."""
    supported = PurePosixPath(path).suffix in _SUPPORTED
    return supported and not is_test(path) and not is_generated(path)


def supported_files(commit: Commit) -> list[str]:
    """One path for each changed supported file. A rename is one file, under its new name."""
    paths = []
    for change in commit.changes:
        for path in (change.new_path, change.old_path):
            if PurePosixPath(path).suffix in _SUPPORTED:
                paths.append(path)
                break
    return paths


def file_types(commit: Commit) -> list[str]:
    return sorted({PurePosixPath(path).suffix for path in supported_files(commit)})


def exclusion(commit: Commit, cut_off: datetime) -> str | None:
    """Why the commit gets no row, or `None` when it is eligible."""
    if len(commit.parents) > 1:
        return "MERGE_COMMIT"
    if not commit.parents:
        return "ROOT_COMMIT"
    if not any(map(_changes_code, commit.changes)):
        return "NO_CODE_FILE"
    if len(supported_files(commit)) > _MAX_SUPPORTED_FILES:
        return "TOO_MANY_FILES"
    if commit.time > (cut_off - _MIN_AGE).timestamp():
        return "TOO_YOUNG"
    return None


def closing_references(message: str, names: set[str]) -> set[int]:
    """The issue numbers the message closes, of the repository that goes by one of `names`."""
    return {
        int(match["number"])
        for match in _CLOSING.finditer(message)
        if match["repository"] is None or match["repository"].casefold() in names
    }


def is_bug_label(label: str, words: tuple[str, ...], not_bug: tuple[str, ...]) -> bool:
    negated = {name.casefold() for name in not_bug}
    return label.casefold() not in negated and has_fix_word(label, words)


def can_be_fix(commit: Commit) -> bool:
    """A fix may be young, and need not be eligible itself."""
    return len(commit.parents) == 1 and len(supported_files(commit)) <= _MAX_SUPPORTED_FILES


def _changes_code(change: Change) -> bool:
    """A rename counts if either name is a code file that is neither a test nor generated."""
    return any(
        PurePosixPath(path).suffix in _CODE and not is_test(path) and not is_generated(path)
        for path in (change.old_path, change.new_path)
    )

"""The dataset's configuration file (TOML). An unknown key is an error, so a typo is not ignored."""

import re
import tomllib
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any

from cs_intelligence.dataset.rules import (
    DEFAULT_BUG_WORDS,
    DEFAULT_FIX_WORDS,
    DEFAULT_NOT_BUG_LABELS,
)

# `owner/name`, where neither part is `.` or `..`: the name is also a path below the clones folder.
_NAME = re.compile(r"(?!\.\.?/)[\w.-]+/(?!\.\.?$)[\w.-]+", re.ASCII)
# A full SHA, so a configured value can never be read by Git as an option or a branch.
_SHA = re.compile(r"[0-9a-f]{40}")


@dataclass(frozen=True)
class Repository:
    name: str
    head: str
    licence: str | None
    """Recorded by hand. A repository without one is not accepted."""
    ignore_revs: tuple[str, ...]
    """Formatting-only commits that blame skips."""


@dataclass(frozen=True)
class Config:
    repositories: tuple[Repository, ...]
    fix_words: tuple[str, ...]
    bug_words: tuple[str, ...]
    """A label with one of these as a whole word marks a bug issue."""
    not_bug_labels: tuple[str, ...]
    """Labels that hold a bug word and negate it."""
    cut_off: datetime
    """The date of the snapshot: a commit must be 180 days older than this."""


def load_config(path: Path) -> Config:
    data = tomllib.loads(path.read_text(encoding="utf-8"))
    _only(data, {"repositories", "fix_words", "bug_words", "not_bug_labels", "cut_off"})
    cut_off = data.get("cut_off")
    if not isinstance(cut_off, datetime) or cut_off.tzinfo is None:
        raise ValueError("cut_off must be a date and time with a zone, as 2026-12-26T00:00:00Z")
    words = _words(data, "fix_words", DEFAULT_FIX_WORDS)
    bug_words = _words(data, "bug_words", DEFAULT_BUG_WORDS)
    not_bug = _words(data, "not_bug_labels", DEFAULT_NOT_BUG_LABELS)
    repositories = []
    for entry in data["repositories"]:
        _only(entry, {"name", "head", "licence", "ignore_revs"})
        name, head = entry["name"], entry["head"]
        if not _NAME.fullmatch(name):
            raise ValueError(f"A repository name must be owner/name: {name}")
        if not _SHA.fullmatch(head):
            raise ValueError(f"The head of {name} must be a full SHA of 40 hex digits")
        ignored = entry.get("ignore_revs", [])
        if not isinstance(ignored, list) or not all(
            isinstance(sha, str) and _SHA.fullmatch(sha) for sha in ignored
        ):
            raise ValueError(f"ignore_revs of {name} must be a list of full SHAs")
        licence = entry.get("licence")
        if licence is not None and not (isinstance(licence, str) and licence.strip()):
            raise ValueError(f"The licence of {name} must be a text")
        repositories.append(Repository(name, head, licence, tuple(ignored)))
    return Config(tuple(repositories), words, bug_words, not_bug, cut_off)


def _words(data: dict[str, Any], key: str, default: tuple[str, ...]) -> tuple[str, ...]:
    words = data.get(key, list(default))
    if not isinstance(words, list) or not all(isinstance(w, str) and w for w in words):
        raise ValueError(f"{key} must be a list of words")
    return tuple(words)


def _only(table: dict[str, Any], keys: set[str]) -> None:
    unknown = sorted(set(table) - keys)
    if unknown:
        raise ValueError(f"Unknown configuration keys: {', '.join(unknown)}")

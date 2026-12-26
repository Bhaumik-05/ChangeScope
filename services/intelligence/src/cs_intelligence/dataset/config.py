"""The dataset's configuration file (TOML). An unknown key is an error, so a typo is not ignored."""

import re
import tomllib
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from cs_intelligence.dataset.rules import DEFAULT_FIX_WORDS

# `owner/name`, where neither part is `.` or `..`: the name is also a path below the clones folder.
_NAME = re.compile(r"(?!\.\.?/)[\w.-]+/(?!\.\.?$)[\w.-]+", re.ASCII)
# A full SHA, so a configured value can never be read by Git as an option or a branch.
_SHA = re.compile(r"[0-9a-f]{40}")


@dataclass(frozen=True)
class Repository:
    name: str
    head: str


@dataclass(frozen=True)
class Config:
    repositories: tuple[Repository, ...]
    fix_words: tuple[str, ...]


def load_config(path: Path) -> Config:
    data = tomllib.loads(path.read_text(encoding="utf-8"))
    _only(data, {"repositories", "fix_words"})
    words = data.get("fix_words", list(DEFAULT_FIX_WORDS))
    if not isinstance(words, list) or not all(isinstance(w, str) and w for w in words):
        raise ValueError("fix_words must be a list of words")
    repositories = []
    for entry in data["repositories"]:
        _only(entry, {"name", "head"})
        name, head = entry["name"], entry["head"]
        if not _NAME.fullmatch(name):
            raise ValueError(f"A repository name must be owner/name: {name}")
        if not _SHA.fullmatch(head):
            raise ValueError(f"The head of {name} must be a full SHA of 40 hex digits")
        repositories.append(Repository(name, head))
    return Config(tuple(repositories), tuple(words))


def _only(table: dict[str, Any], keys: set[str]) -> None:
    unknown = sorted(set(table) - keys)
    if unknown:
        raise ValueError(f"Unknown configuration keys: {', '.join(unknown)}")

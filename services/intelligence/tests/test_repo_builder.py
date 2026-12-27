"""The test repository builder gives the same commits on every run and system.

The expected SHAs are computed here from the bytes of Git's object format, written out by hand,
not read back from Git or from the builder.
"""

import hashlib
import os
from datetime import UTC, datetime
from pathlib import Path

import pytest
from repo_builder import RepoBuilder

WHO = "ChangeScope Fixture <fixture@changescope.invalid>"
# 1 and 2 January 2026, 00:00 UTC, in seconds since 1970.
FIRST = datetime(2026, 1, 1, tzinfo=UTC)
SECOND = datetime(2026, 1, 2, tzinfo=UTC)


def object_id(kind: str, body: bytes) -> bytes:
    return hashlib.sha1(f"{kind} {len(body)}\0".encode() + body).digest()


def blob(text: str) -> bytes:
    return object_id("blob", text.encode())


def tree(*entries: tuple[str, str, bytes]) -> bytes:
    """Entries as (mode, name, id), already in Git's order."""
    return object_id("tree", b"".join(f"{m} {n}\0".encode() + i for m, n, i in entries))


def commit(root: bytes, parent: str | None, seconds: int, message: str) -> str:
    lines = [f"tree {root.hex()}"]
    if parent is not None:
        lines.append(f"parent {parent}")
    lines += [f"author {WHO} {seconds} +0000", f"committer {WHO} {seconds} +0000", "", message, ""]
    return object_id("commit", "\n".join(lines).encode()).hex()


def two_commits(folder: Path) -> tuple[str, str]:
    repo = RepoBuilder(folder)
    first = repo.commit("add a", {"server/a.ts": "one\n", "old.css": "p {}\n"}, FIRST)
    # CRLF is stored as written, so no system's line-ending setting can change the SHA.
    second = repo.commit("change a", {"server/a.ts": "two\r\n", "old.css": None}, SECOND)
    return first, second


def expected() -> tuple[str, str]:
    first_root = tree(
        ("100644", "old.css", blob("p {}\n")),
        ("40000", "server", tree(("100644", "a.ts", blob("one\n")))),
    )
    second_root = tree(("40000", "server", tree(("100644", "a.ts", blob("two\r\n")))))
    first = commit(first_root, None, 1767225600, "add a")
    return first, commit(second_root, first, 1767312000, "change a")


def test_the_shas_are_the_hand_computed_ones(tmp_path: Path) -> None:
    assert two_commits(tmp_path / "repo.git") == expected()


def test_the_callers_git_settings_change_nothing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    config = tmp_path / "global.gitconfig"
    config.write_text("[core]\n\tautocrlf = true\n[init]\n\tdefaultObjectFormat = sha256\n")
    monkeypatch.setenv("GIT_CONFIG_GLOBAL", str(config))
    monkeypatch.setenv("GIT_AUTHOR_NAME", "Someone Else")
    monkeypatch.setenv("GIT_COMMITTER_DATE", "2000-01-01T00:00:00Z")
    monkeypatch.setenv("GIT_DIR", os.fspath(tmp_path / "elsewhere"))

    assert two_commits(tmp_path / "repo.git") == expected()


def test_a_time_without_a_zone_is_refused(tmp_path: Path) -> None:
    repo = RepoBuilder(tmp_path / "repo.git")
    with pytest.raises(ValueError, match="time zone"):
        repo.commit("add a", {"a.ts": "one\n"}, datetime(2026, 1, 1))

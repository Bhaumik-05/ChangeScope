"""Which commit wrote each line of a file.

The whole file is blamed, never only the wanted lines (`-L`): Git needs 40 letters and digits to
follow a copy, and with `-L` a short line of a moved block is blamed on the commit that moved it.
"""

import re
from collections.abc import Iterable
from pathlib import Path

from cs_intelligence.dataset.git import Git, GitError

IGNORE_FILE = ".git-blame-ignore-revs"

# `<sha> <line in that commit> <line in this file>`, then a count on the first line of a group.
# Every other line of the output starts with a word or a tab.
_HEADER = re.compile(rb"^([0-9a-f]{40}) \d+ (\d+)", re.MULTILINE)
_SHA = re.compile(rb"[0-9a-fA-F]{40}")


class UnknownRevision(Exception):
    """A commit to skip that is not in the clone."""

    def __init__(self, entries: list[str]) -> None:
        super().__init__(", ".join(entries))
        self.entries = entries


def ignored_revisions(git: Git, head: str, configured: Iterable[str]) -> frozenset[str]:
    """The commits of the repository's ignore file at the head, and the configured ones."""
    listed = list(configured)
    unknown = []
    entry = git.run("ls-tree", head, "--", IGNORE_FILE).split()
    if entry and entry[1] == b"blob":
        content = git.run("cat-file", "blob", entry[2].decode())
        for number, line in enumerate(content.split(b"\n"), 1):
            listing = line.split(b"#")[0].strip()
            if _SHA.fullmatch(listing):
                listed.append(listing.decode().lower())
            elif listing:
                # The line could hold any text, so it is named and not quoted.
                unknown.append(f"{IGNORE_FILE} line {number}")
    found = set()
    for sha in listed:
        try:
            found.add(git.run("rev-parse", "--verify", f"{sha}^{{commit}}").decode().strip())
        except GitError:
            unknown.append(sha)
    if unknown:
        raise UnknownRevision(sorted(set(unknown)))
    return frozenset(found)


def blame(git: Git, revision: str, path: str, ignore_file: Path) -> dict[int, str]:
    """`ignore_file` lists full SHAs of commits to look past, one a line."""
    output = git.run(
        "blame",
        "--porcelain",
        "-w",
        "-M",
        "-C",
        "--no-textconv",
        "--no-progress",
        "--ignore-revs-file=",  # clears a list from the clone's own settings
        f"--ignore-revs-file={ignore_file}",
        revision,
        "--",
        path,
    )
    return {int(line): sha.decode() for sha, line in _HEADER.findall(output)}

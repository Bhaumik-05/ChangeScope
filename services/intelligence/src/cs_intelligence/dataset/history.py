"""Every commit reachable from the pinned head, read with one `git log`."""

from dataclasses import dataclass

from cs_intelligence.dataset.git import Git


@dataclass(frozen=True)
class Change:
    """One changed file of a commit. A rename has two paths; otherwise both are the same."""

    status: str
    old_mode: str
    new_mode: str
    old_blob: str
    new_blob: str
    old_path: str
    new_path: str


@dataclass(frozen=True)
class Commit:
    sha: str
    parents: tuple[str, ...]
    time: int
    """Committer time, in seconds since 1970."""
    message: str
    changes: tuple[Change, ...]
    """Empty for a merge commit."""


def read_history(git: Git, head: str) -> list[Commit]:
    output = git.run(
        "log",
        "-z",
        "--raw",
        "--no-abbrev",
        "--root",
        "--diff-merges=off",
        "-M50%",
        "-l0",
        "--no-decorate",
        "--no-show-signature",
        "--encoding=UTF-8",
        "--format=%x00%H%x00%P%x00%ct%x00%B",
        head,
        "--",
    )
    # A commit is: an empty token, its four fields, then each raw entry and its one or two paths.
    tokens = output.split(b"\0")
    commits = []
    at = 0
    while at + 4 < len(tokens):
        sha, parents, time, message = tokens[at + 1 : at + 5]
        at += 5
        changes = []
        while at < len(tokens) and tokens[at]:
            old_mode, new_mode, old_blob, new_blob, status = (
                tokens[at].decode().lstrip("\n:").split()
            )
            paths = 2 if status[0] in "RC" else 1
            old_path, new_path = _path(tokens[at + 1]), _path(tokens[at + paths])
            changes.append(
                Change(status[0], old_mode, new_mode, old_blob, new_blob, old_path, new_path)
            )
            at += 1 + paths
        commits.append(
            Commit(
                sha.decode(),
                tuple(parents.decode().split()),
                int(time),
                message.decode("utf-8", errors="replace"),
                tuple(changes),
            )
        )
    return commits


def _path(raw: bytes) -> str:
    # A path that is not UTF-8 must still name the same file when it is given back to Git.
    return raw.decode("utf-8", errors="surrogateescape")

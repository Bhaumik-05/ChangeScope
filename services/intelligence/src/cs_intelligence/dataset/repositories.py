"""Which clones are read and which repositories are accepted (SRS §4.6.1)."""

import json
from typing import Any

from cs_intelligence.dataset.git import Git, GitError
from cs_intelligence.dataset.history import Commit
from cs_intelligence.dataset.rules import supported_files

_MIN_COMMITS = 300
_MIN_REPOSITORIES = 3
_REGULAR = {b"100644", b"100755"}


class RepositoryError(Exception):
    """A repository that cannot be labelled. `code` is stable; `details` goes into the summary."""

    def __init__(self, code: str, details: dict[str, Any] | None = None) -> None:
        super().__init__(f"{code} {details}" if details else code)
        self.code = code
        self.details = details or {}


class UnknownRevision(RepositoryError):
    """A pinned or listed commit that is not in the clone."""

    def __init__(self, entries: list[str]) -> None:
        super().__init__("UNKNOWN_REVISION", {"unknown_revisions": entries})


class TooFewRepositories(Exception):
    def __init__(self, accepted: int) -> None:
        super().__init__(
            f"TOO_FEW_REPOSITORIES: sampling has {accepted} of {_MIN_REPOSITORIES} "
            "accepted repositories"
        )


def check_clone(git: Git, head: str) -> None:
    """A clone must hold all its history, and the pinned head."""
    shallow = git.run("rev-parse", "--is-shallow-repository").strip() == b"true"
    settings = git.run("config", "--local", "--list", "--name-only", "-z").split(b"\0")
    partial = any(
        name == b"extensions.partialclone"
        or (name.startswith(b"remote.") and name.endswith((b".promisor", b".partialclonefilter")))
        for name in settings
    )
    if shallow or partial:
        raise RepositoryError("SHALLOW_CLONE")
    try:
        git.run("rev-parse", "--verify", f"{head}^{{commit}}")
    except GitError:
        raise UnknownRevision([head]) from None


def rejections(git: Git, head: str, licence: str | None, commits: list[Commit]) -> list[str]:
    """Every condition the repository fails; an accepted one gives an empty list."""
    packages = _dependencies(git, head)
    failed = []
    if "react" not in packages:
        failed.append("NO_REACT")
    if "express" not in packages:
        failed.append("NO_EXPRESS")
    if packages.isdisjoint({"mongoose", "mongodb"}):
        failed.append("NO_MONGODB")
    touching = sum(len(c.parents) < 2 and bool(supported_files(c)) for c in commits)
    if touching < _MIN_COMMITS:
        failed.append("TOO_FEW_COMMITS")
    if licence is None:
        failed.append("NO_LICENCE")
    return failed


def require_enough_for_sampling(summary: dict[str, Any]) -> None:
    """An accepted repository is one the summary has counts for."""
    accepted = sum("eligible" in repository for repository in summary["repositories"])
    if accepted < _MIN_REPOSITORIES:
        raise TooFewRepositories(accepted)


def _dependencies(git: Git, head: str) -> set[str]:
    """The packages that any `package.json` at the head depends on. A broken one names none."""
    names: set[str] = set()
    # An entry is `<mode> <type> <sha>\t<path>`.
    for entry in git.run("ls-tree", "-r", "-z", head).split(b"\0"):
        meta, _, path = entry.partition(b"\t")
        if path.rpartition(b"/")[2] != b"package.json" or meta.split()[0] not in _REGULAR:
            continue
        try:
            manifest = json.loads(
                git.run("cat-file", "blob", meta.split()[2].decode()).decode("utf-8-sig")
            )
        except UnicodeDecodeError, json.JSONDecodeError:
            continue
        if not isinstance(manifest, dict):
            continue
        for section in ("dependencies", "devDependencies"):
            if isinstance(manifest.get(section), dict):
                names.update(manifest[section])
    return names

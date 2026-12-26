"""The one way this package runs Git.

An argument list, never a shell, and nothing of the caller's Git setup: no `GIT_*` variable, no
system or global file, no replace object and no fetch of a missing one.
"""

import os
import subprocess
import tempfile
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path


class GitError(RuntimeError):
    pass


class Git:
    def __init__(self, repository: Path, empty: Path) -> None:
        """`empty` is an empty file that stands in for the settings files Git would read."""
        repository = repository.resolve()
        self._base = ["git", "-C", str(repository), "--no-replace-objects"]
        for option in (
            "core.fsmonitor=false",
            f"core.attributesFile={empty}",
            "core.quotePath=false",
            "diff.algorithm=myers",
        ):
            self._base += ["-c", option]
        self._env = {k: v for k, v in os.environ.items() if not k.upper().startswith("GIT_")}
        self._env |= {
            "GIT_CONFIG_GLOBAL": str(empty),
            "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_ATTR_NOSYSTEM": "1",
            "GIT_NO_LAZY_FETCH": "1",
            # A missing clone must fail, not answer from a repository around it.
            "GIT_CEILING_DIRECTORIES": str(repository.parent),
            "LC_ALL": "C",
        }

    def run(self, *args: str) -> bytes:
        run = subprocess.run(  # noqa: S603 - an argument list, no shell
            [*self._base, *args], capture_output=True, env=self._env, check=False
        )
        if run.returncode != 0:
            # Git's own message is left out: it can quote the repository's text.
            raise GitError(f"git {args[0]} failed with exit code {run.returncode}")
        return run.stdout


@contextmanager
def open_git(repository: Path) -> Iterator[Git]:
    with tempfile.TemporaryDirectory() as folder:
        empty = Path(folder) / "empty"
        empty.write_bytes(b"")
        yield Git(repository, empty)

"""Builds small Git repositories for tests, with fixed identities and dates, so SHAs never change.

Commits are written with `git fast-import` into a bare repository: nothing is checked out, no hook
runs and no line ending is converted.
"""

import os
import subprocess
from datetime import datetime
from pathlib import Path

NAME = "ChangeScope Fixture"
EMAIL = "fixture@changescope.invalid"


class RepoBuilder:
    """A bare repository with one branch, `main`, that grows one commit at a time."""

    def __init__(self, path: Path) -> None:
        self.path = path
        self._head: str | None = None
        # No variable or file of the developer's machine may change a commit.
        empty = path.parent / f"{path.name}.empty-gitconfig"
        empty.write_bytes(b"")
        self._env = {k: v for k, v in os.environ.items() if not k.upper().startswith("GIT_")}
        self._env |= {"GIT_CONFIG_GLOBAL": str(empty), "GIT_CONFIG_NOSYSTEM": "1"}
        self._git(
            "init", "--quiet", "--bare", "--object-format=sha1", "--initial-branch=main", str(path)
        )

    def commit(
        self,
        message: str,
        files: dict[str, str | None],
        when: datetime,
        merge: str | None = None,
    ) -> str:
        """Commits `files` on top of the last commit and returns the new SHA.

        A text writes the file, `None` deletes it, and every other file stays as it was.
        `merge` is a second parent.
        """
        if when.tzinfo is None:
            raise ValueError(f"The commit time needs a time zone: {when.isoformat()}")
        who = f"{NAME} <{EMAIL}> {int(when.timestamp())} +0000".encode()
        stream = [b"commit refs/heads/main\n", b"author %s\ncommitter %s\n" % (who, who)]
        stream.append(_data(f"{message}\n"))
        if self._head is not None:
            stream.append(f"from {self._head}\n".encode())
        if merge is not None:
            stream.append(f"merge {merge}\n".encode())
        for name, text in files.items():
            if text is None:
                stream.append(f"D {name}\n".encode())
            else:
                stream += [f"M 100644 inline {name}\n".encode(), _data(text)]
        self._git("--git-dir", str(self.path), "fast-import", "--quiet", stdin=b"".join(stream))
        self._head = self._git("--git-dir", str(self.path), "rev-parse", "main")
        return self._head

    def commit_series(self, count: int, path: str, when: datetime) -> str:
        """Commits `count` new versions of one file in a single call, and returns the last SHA."""
        who = f"{NAME} <{EMAIL}> {int(when.timestamp())} +0000".encode()
        stream = []
        for number in range(count):
            stream += [b"commit refs/heads/main\n", b"author %s\ncommitter %s\n" % (who, who)]
            stream.append(_data(f"change {number}\n"))
            if number == 0 and self._head is not None:
                stream.append(f"from {self._head}\n".encode())
            stream += [f"M 100644 inline {path}\n".encode(), _data(f"v = {number};\n")]
        self._git("--git-dir", str(self.path), "fast-import", "--quiet", stdin=b"".join(stream))
        self._head = self._git("--git-dir", str(self.path), "rev-parse", "main")
        return self._head

    def clone_to(self, path: Path, *options: str) -> None:
        """A bare clone of this repository, made as over a network, so options like depth work."""
        self._git("--git-dir", str(self.path), "config", "uploadpack.allowFilter", "true")
        self._git("clone", "--quiet", "--bare", *options, self.path.as_uri(), str(path))

    def _git(self, *args: str, stdin: bytes = b"") -> str:
        run = subprocess.run(  # noqa: S603 - an argument list, no shell
            ["git", *args], input=stdin, capture_output=True, env=self._env, check=False
        )
        if run.returncode != 0:
            raise RuntimeError(f"git {' '.join(args)}: {run.stderr.decode(errors='replace')}")
        return run.stdout.decode().strip()


def _data(text: str) -> bytes:
    """A block of text in the input format of `git fast-import`."""
    body = text.encode()
    return b"data %d\n%s\n" % (len(body), body)

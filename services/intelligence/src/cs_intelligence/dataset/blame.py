"""Which commit wrote each line of a file.

The whole file is blamed, never only the wanted lines (`-L`): Git needs 40 letters and digits to
follow a copy, and with `-L` a short line of a moved block is blamed on the commit that moved it.
"""

import re

from cs_intelligence.dataset.git import Git

# `<sha> <line in that commit> <line in this file>`, then a count on the first line of a group.
# Every other line of the output starts with a word or a tab.
_HEADER = re.compile(rb"^([0-9a-f]{40}) \d+ (\d+)", re.MULTILINE)


def blame(git: Git, revision: str, path: str) -> dict[int, str]:
    output = git.run(
        "blame",
        "--porcelain",
        "-w",
        "-M",
        "-C",
        "--no-textconv",
        "--no-progress",
        "--ignore-revs-file=",
        revision,
        "--",
        path,
    )
    return {int(line): sha.decode() for sha, line in _HEADER.findall(output)}

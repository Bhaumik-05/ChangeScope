"""Builds repositories where the builder expects clones, and runs `label` on them."""

import json
from collections.abc import Collection, Sequence
from pathlib import Path
from typing import Any

from repo_builder import RepoBuilder

from cs_intelligence.dataset.cli import main

NAME = "acme/shop"
CUT_OFF = "2026-12-26T00:00:00Z"


def builder(folder: Path, name: str = NAME) -> RepoBuilder:
    path = folder / "clones" / name
    path.parent.mkdir(parents=True, exist_ok=True)
    return RepoBuilder(path)


def text(*lines: str) -> str:
    return "".join(f"{line}\n" for line in lines)


def label(
    folder: Path,
    repositories: Sequence[tuple[str, str, Sequence[str]]],
    unlicensed: Collection[str] = (),
    options: Sequence[str] = (),
) -> tuple[int, list[dict[str, Any]], dict[str, Any]]:
    """Exit code, rows and summary. A repository is its name, head and extra commits to skip."""
    config = folder / "config.toml"
    tables = "".join(
        f'[[repositories]]\nname = "{name}"\nhead = "{head}"\n'
        f"ignore_revs = {json.dumps(list(ignored))}\n"
        + ("" if name in unlicensed else 'licence = "MIT"\n')
        for name, head, ignored in repositories
    )
    config.write_text(f"cut_off = {CUT_OFF}\n{tables}", encoding="utf-8")
    out = folder / "out"
    status = main(
        [
            "label",
            "--config",
            str(config),
            "--clones",
            str(folder / "clones"),
            "--out",
            str(out),
            *options,
        ]
    )
    final = out / "labels.jsonl"
    labels = (final if final.exists() else out / "labels.partial").read_bytes()
    summary = (out / "summary.json").read_bytes()
    assert b"\r" not in labels + summary
    return status, [json.loads(line) for line in labels.decode().splitlines()], json.loads(summary)


def run(
    folder: Path, head: str, ignored: Sequence[str] = ()
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """The label rows and the summary of the one repository."""
    status, rows, summary = label(folder, [(NAME, head, ignored)])
    assert status == 0
    return rows, summary

"""Builds a repository where the builder expects a clone, and runs `label` on it."""

import json
from pathlib import Path
from typing import Any

from repo_builder import RepoBuilder

from cs_intelligence.dataset.cli import main

NAME = "acme/shop"
CUT_OFF = "2026-12-26T00:00:00Z"


def builder(folder: Path) -> RepoBuilder:
    path = folder / "clones" / NAME
    path.parent.mkdir(parents=True)
    return RepoBuilder(path)


def text(*lines: str) -> str:
    return "".join(f"{line}\n" for line in lines)


def run(folder: Path, head: str) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """The label rows and the summary of the one repository."""
    config = folder / "config.toml"
    config.write_text(
        f'cut_off = {CUT_OFF}\n[[repositories]]\nname = "{NAME}"\nhead = "{head}"\n',
        encoding="utf-8",
    )
    out = folder / "out"
    status = main(
        ["label", "--config", str(config), "--clones", str(folder / "clones"), "--out", str(out)]
    )
    assert status == 0
    labels = (out / "labels.jsonl").read_bytes()
    summary = (out / "summary.json").read_bytes()
    assert b"\r" not in labels + summary
    return [json.loads(line) for line in labels.decode().splitlines()], json.loads(summary)

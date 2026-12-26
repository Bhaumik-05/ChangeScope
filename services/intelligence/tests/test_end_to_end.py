"""From a configuration and a local clone to `labels.jsonl`.

Which commit wrote which line is worked out by hand from the file texts below.
"""

import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
from repo_builder import RepoBuilder

from cs_intelligence.dataset.cli import main

NAME = "acme/shop"


def when(day: int) -> datetime:
    return datetime(2025, 1, day, tzinfo=UTC)


def text(*lines: str) -> str:
    return "".join(f"{line}\n" for line in lines)


def builder(folder: Path) -> RepoBuilder:
    path = folder / "clones" / NAME
    path.parent.mkdir(parents=True)
    return RepoBuilder(path)


def label(folder: Path, head: str) -> list[dict[str, Any]]:
    config = folder / "config.toml"
    config.write_text(f'[[repositories]]\nname = "{NAME}"\nhead = "{head}"\n', encoding="utf-8")
    out = folder / "out"
    status = main(
        ["label", "--config", str(config), "--clones", str(folder / "clones"), "--out", str(out)]
    )
    assert status == 0
    written = (out / "labels.jsonl").read_bytes()
    assert b"\r" not in written
    return [json.loads(line) for line in written.decode().splitlines()]


def row(parent: str, head: str, *fixes: str) -> dict[str, Any]:
    return {
        "repository": NAME,
        "parent_sha": parent,
        "head_sha": head,
        "label": 1 if fixes else 0,
        "fix_shas": sorted(fixes),
        "label_source": ["message"] * len(fixes),
    }


START = 'export const name = "shop";'
TAX = "export const tax = 0.2;"
FAULTY = "export const total = (a: number, b: number) => a - b;"
FIXED = "export const total = (a: number, b: number) => a + b;"
CART = "export const cart: string[] = [];"


def test_the_commit_that_wrote_a_fixed_line_is_labelled(tmp_path: Path) -> None:
    repo = builder(tmp_path)
    root = repo.commit("start", {"server/a.ts": text(START, TAX)}, when(1))
    a = repo.commit("add total", {"server/a.ts": text(START, TAX, FAULTY)}, when(2))
    b = repo.commit("add cart", {"server/a.ts": text(START, TAX, FAULTY, CART)}, when(3))
    f = repo.commit("fix: total", {"server/a.ts": text(START, TAX, FIXED, CART)}, when(4))

    # The root commit has no parent, so it gets no row.
    expected = [row(root, a, f), row(a, b), row(b, f)]
    assert label(tmp_path, f) == sorted(expected, key=lambda r: r["head_sha"])


def test_words_that_only_contain_a_fix_word_label_nothing(tmp_path: Path) -> None:
    repo = builder(tmp_path)
    root = repo.commit("start", {"server/a.ts": text(START)}, when(1))
    a = repo.commit("add total", {"server/a.ts": text(START, FAULTY)}, when(2))
    b = repo.commit("prefix the path", {"server/a.ts": text(START, FIXED)}, when(3))
    c = repo.commit("add fixtures", {"server/a.ts": text(TAX, FIXED)}, when(4))

    expected = [row(root, a), row(a, b), row(b, c)]
    assert label(tmp_path, c) == sorted(expected, key=lambda r: r["head_sha"])


def test_only_history_up_to_the_pinned_head_is_read(tmp_path: Path) -> None:
    repo = builder(tmp_path)
    root = repo.commit("start", {"server/a.ts": text(START)}, when(1))
    a = repo.commit("add total", {"server/a.ts": text(START, FAULTY)}, when(2))
    repo.commit("fix: total", {"server/a.ts": text(START, FIXED)}, when(3))

    assert label(tmp_path, a) == [row(root, a)]


def test_a_renamed_file_is_blamed_under_its_old_name(tmp_path: Path) -> None:
    repo = builder(tmp_path)
    root = repo.commit("start", {"server/a.ts": text(START, TAX, CART)}, when(1))
    a = repo.commit("add total", {"server/a.ts": text(START, TAX, CART, FAULTY)}, when(2))
    f = repo.commit(
        "fix the total",
        {"server/a.ts": None, "server/sum.ts": text(START, TAX, CART, FIXED)},
        when(3),
    )

    expected = [row(root, a, f), row(a, f)]
    assert label(tmp_path, f) == sorted(expected, key=lambda r: r["head_sha"])


def test_the_callers_git_settings_change_nothing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    repo = builder(tmp_path)
    root = repo.commit("start", {"server/a.ts": text(START)}, when(1))
    a = repo.commit("add total", {"server/a.ts": text(START, FAULTY)}, when(2))
    f = repo.commit("fix: total", {"server/a.ts": text(START, FIXED)}, when(3))

    config = tmp_path / "global.gitconfig"
    config.write_text("[diff]\n\tnoprefix = true\n\texternal = does-not-exist\n", encoding="utf-8")
    monkeypatch.setenv("GIT_CONFIG_GLOBAL", str(config))
    monkeypatch.setenv("GIT_DIR", str(tmp_path / "elsewhere"))
    monkeypatch.setenv("GIT_EXTERNAL_DIFF", "does-not-exist")

    expected = [row(root, a, f), row(a, f)]
    assert label(tmp_path, f) == sorted(expected, key=lambda r: r["head_sha"])

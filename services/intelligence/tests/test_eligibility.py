"""The four eligibility rules and the cut-off (spec, "Eligible commits"), with hand-made histories."""

from datetime import UTC, datetime
from pathlib import Path

import pytest
from dataset_run import builder, run, text

from cs_intelligence.dataset.config import load_config
from cs_intelligence.dataset.rules import is_generated, is_test

FAULTY = "export const total = (a: number, b: number) => a - b;"
FIXED = "export const total = (a: number, b: number) => a + b;"
CART = "export const cart: string[] = [];"


def when(month: int, day: int) -> datetime:
    return datetime(2026, month, day, tzinfo=UTC)


def styles(count: int, rule: str) -> dict[str, str | None]:
    return {f"client/s{n}.css": rule for n in range(count)}


def excluded(**counts: int) -> dict[str, int]:
    reasons = ("MERGE_COMMIT", "ROOT_COMMIT", "NO_CODE_FILE", "TOO_MANY_FILES", "TOO_YOUNG")
    return {reason: counts.get(reason, 0) for reason in reasons}


def test_only_a_commit_that_passes_every_rule_has_a_row(tmp_path: Path) -> None:
    repo = builder(tmp_path)
    day = when(1, 1)
    root = repo.commit("start", {"server/a.ts": text(CART)}, day)
    repo.commit("fix: merge the branch", {"server/a.ts": text(FAULTY)}, day, merge=root)
    repo.commit("describe", {"README.md": "Shop\n"}, day)
    repo.commit("style", {"client/a.css": "p {}\n"}, day)
    repo.commit("test", {"server/a.test.ts": "one\n", "server/__tests__/b.ts": "two\n"}, day)
    repo.commit("bundle", {"dist/a.js": "one\n", "client/app.min.js": "two\n"}, day)
    # 51 supported files, one of them code.
    repo.commit("restyle", {"server/b.ts": "one\n", **styles(50, "a {}\n")}, day)
    # 50 supported files; the Markdown file does not count.
    last = repo.commit(
        "restyle again",
        {"server/b.ts": "two\n", "README.md": "Shop 2\n", **styles(49, "b {}\n")},
        day,
    )

    rows, summary = run(tmp_path, last)

    assert [row["head_sha"] for row in rows] == [last]
    [counts] = summary["repositories"]
    assert counts["eligible"] == 1
    assert counts["excluded"] == excluded(
        MERGE_COMMIT=1, ROOT_COMMIT=1, NO_CODE_FILE=4, TOO_MANY_FILES=1
    )


def test_a_commit_is_old_enough_after_180_days(tmp_path: Path) -> None:
    repo = builder(tmp_path)
    repo.commit("start", {"server/a.ts": text(CART)}, when(1, 1))
    # 180 and 179 days before the cut-off of 26 December, and a fix 10 days before it.
    old = repo.commit("add total", {"server/a.ts": text(CART, FAULTY)}, when(6, 29))
    repo.commit("add tax", {"server/b.ts": text(FAULTY)}, when(6, 30))
    fix = repo.commit(
        "fix: total", {"server/a.ts": text(CART, FIXED), "server/b.ts": text(FIXED)}, when(12, 16)
    )

    rows, summary = run(tmp_path, fix)

    assert [(row["head_sha"], row["label"], row["fix_shas"]) for row in rows] == [(old, 1, [fix])]
    [counts] = summary["repositories"]
    # The fix and the younger commit that it also traces to.
    assert counts["excluded"] == excluded(ROOT_COMMIT=1, TOO_YOUNG=2)
    assert counts["inducing_excluded"] == excluded(TOO_YOUNG=1)


def test_a_fix_that_changes_more_than_50_supported_files_is_not_one(tmp_path: Path) -> None:
    repo = builder(tmp_path)
    repo.commit("start", {"server/a.ts": text(CART)}, when(1, 1))
    repo.commit("add total", {"server/a.ts": text(CART, FAULTY)}, when(1, 2))
    head = repo.commit(
        "fix: everything",
        {"server/a.ts": text(CART, FIXED), **styles(50, "a {}\n")},
        when(1, 3),
    )

    rows, summary = run(tmp_path, head)

    assert [(row["label"], row["fix_shas"]) for row in rows] == [(0, [])]
    assert summary["repositories"][0]["fixes"] == 0


@pytest.mark.parametrize(
    "path",
    [
        "a.test.ts",
        "src/a.spec.tsx",
        "test/a.js",
        "server/tests/a.js",
        "src/__tests__/a.ts",
        "src/__mocks__/a.ts",
        "e2e/a.ts",
        "cypress/a.js",
    ],
)
def test_test_files(path: str) -> None:
    assert is_test(path)


@pytest.mark.parametrize("path", ["latest.ts", "testing/a.js", "src/test.ts", "spec/a.js"])
def test_not_test_files(path: str) -> None:
    assert not is_test(path)


@pytest.mark.parametrize(
    "path",
    [
        "node_modules/a.js",
        "client/dist/a.js",
        "build/a.js",
        "out/a.js",
        "coverage/a.js",
        ".next/a.js",
        "a.min.js",
        "client/a.min.css",
    ],
)
def test_generated_files(path: str) -> None:
    assert is_generated(path)


@pytest.mark.parametrize("path", ["build.js", "distance/a.js", "src/out.ts", "admin.js"])
def test_not_generated_files(path: str) -> None:
    assert not is_generated(path)


@pytest.mark.parametrize(
    "cut_off", ["", "cut_off = 2026-12-26\n", "cut_off = 2026-12-26T00:00:00\n"]
)
def test_the_cut_off_must_be_an_instant(tmp_path: Path, cut_off: str) -> None:
    config = tmp_path / "config.toml"
    config.write_text(f"repositories = []\n{cut_off}", encoding="utf-8")
    with pytest.raises(ValueError, match="cut_off"):
        load_config(config)

"""Which commit a fixed line is traced to (spec, "SZZ", steps 3 and 4)."""

import hashlib
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
from dataset_run import NAME, builder, label, run, text
from repo_builder import RepoBuilder

IGNORE_FILE = ".git-blame-ignore-revs"
UNKNOWN = "0123456789" * 4


def day(number: int) -> datetime:
    return datetime(2025, 1, number, tzinfo=UTC)


def start(repo: RepoBuilder) -> str:
    return repo.commit("start", {"server/start.ts": "export {};\n"}, day(1))


def inducing(rows: list[dict[str, Any]]) -> set[str]:
    return {row["head_sha"] for row in rows if row["label"] == 1}


SHOP = 'export const name = "shop";'
FUNCTION = (
    "export function totalWithTax(amount: number, rate: number) {",
    "  const tax = amount * rate;",
    "  return amount - tax;",
    "}",
)
FIXED_FUNCTION = tuple(line.replace("amount - tax", "amount + tax") for line in FUNCTION)


def test_a_line_moved_to_another_file_is_traced_to_its_writer(tmp_path: Path) -> None:
    repo = builder(tmp_path)
    start(repo)
    writer = repo.commit("add", {"server/a.ts": text(SHOP, *FUNCTION)}, day(2))
    repo.commit("move", {"server/a.ts": text(SHOP), "server/b.ts": text(*FUNCTION)}, day(3))
    fix = repo.commit("fix: total", {"server/b.ts": text(*FIXED_FUNCTION)}, day(4))

    rows, _ = run(tmp_path, fix)

    assert inducing(rows) == {writer}


def test_a_moved_block_under_40_letters_and_digits_stays_with_its_mover(tmp_path: Path) -> None:
    """Git's limit, which the summary states."""
    repo = builder(tmp_path)
    start(repo)
    repo.commit("add", {"server/a.ts": text(SHOP, "let n = 1;", "n--;")}, day(2))
    mover = repo.commit(
        "move", {"server/a.ts": text(SHOP), "server/b.ts": text("let n = 1;", "n--;")}, day(3)
    )
    fix = repo.commit("fix: count", {"server/b.ts": text("let n = 1;", "n++;")}, day(4))

    rows, _ = run(tmp_path, fix)

    assert inducing(rows) == {mover}


def test_a_rename_is_not_blamed(tmp_path: Path) -> None:
    repo = builder(tmp_path)
    start(repo)
    writer = repo.commit("add", {"server/a.ts": text(SHOP, *FUNCTION)}, day(2))
    repo.commit("rename", {"server/a.ts": None, "server/b.ts": text(SHOP, *FUNCTION)}, day(3))
    fix = repo.commit("fix: total", {"server/b.ts": text(SHOP, *FIXED_FUNCTION)}, day(4))

    rows, _ = run(tmp_path, fix)

    assert inducing(rows) == {writer}


WRAPPED = ("go(", "  first,", "  second - 1,", ");")


def rewrapped(repo: RepoBuilder) -> tuple[str, str, str]:
    """A faulty line, a commit that only wraps it, and the fix of one of the new lines."""
    start(repo)
    writer = repo.commit("add", {"server/a.ts": text("go(first, second - 1);")}, day(2))
    wrapper = repo.commit("format", {"server/a.ts": text(*WRAPPED)}, day(3))
    fixed = text(*WRAPPED).replace("- 1", "+ 1")
    fix = repo.commit("fix: go", {"server/a.ts": fixed}, day(4))
    return writer, wrapper, fix


def test_a_configured_commit_is_skipped(tmp_path: Path) -> None:
    writer, wrapper, fix = rewrapped(builder(tmp_path))

    with_it, _ = run(tmp_path, fix, ignored=[wrapper])
    without_it, _ = run(tmp_path, fix)

    assert inducing(with_it) == {writer}
    assert inducing(without_it) == {wrapper}
    assert with_it[0]["label_rule_version"] != without_it[0]["label_rule_version"]


def test_the_list_of_one_repository_has_no_effect_on_another(tmp_path: Path) -> None:
    # The same history twice, so both have the same SHAs.
    writer, wrapper, fix = rewrapped(builder(tmp_path, "acme/one"))
    assert rewrapped(builder(tmp_path, "acme/two")) == (writer, wrapper, fix)

    status, rows, _ = label(tmp_path, [("acme/one", fix, [wrapper]), ("acme/two", fix, [])])

    assert status == 0
    assert {(r["repository"], r["head_sha"]) for r in rows if r["label"]} == {
        ("acme/one", writer),
        ("acme/two", wrapper),
    }


def test_the_ignore_file_at_the_pinned_head_is_skipped_too(tmp_path: Path) -> None:
    repo = builder(tmp_path)
    writer, wrapper, _ = rewrapped(repo)
    listing = text("# formatting only", "", f"{wrapper}  # wrapped")
    head = repo.commit("ignore", {IGNORE_FILE: listing}, day(5))

    rows, _ = run(tmp_path, head)

    assert inducing(rows) == {writer}


def test_a_listed_commit_that_blame_still_names_is_dropped_and_counted(tmp_path: Path) -> None:
    repo = builder(tmp_path)
    start(repo)
    repo.commit("add", {"server/a.ts": text(SHOP)}, day(2))
    listed = repo.commit("reformat", {"server/a.ts": text(SHOP, "count--;")}, day(3))
    fix = repo.commit("fix: count", {"server/a.ts": text(SHOP, "count++;")}, day(4))

    rows, summary = run(tmp_path, fix, ignored=[listed])

    assert inducing(rows) == set()
    assert summary["repositories"][0]["dropped_listed_commits"] == 1


@pytest.mark.parametrize("place", ["configuration", "file", "short SHA in the file"])
def test_a_listed_commit_that_is_not_in_the_clone_fails_that_repository(
    tmp_path: Path, place: str
) -> None:
    bad = builder(tmp_path, "acme/bad")
    _, wrapper, head = rewrapped(bad)
    ignored: list[str] = []
    if place == "configuration":
        ignored = [UNKNOWN]
    else:
        entry = UNKNOWN if place == "file" else wrapper[:12]
        head = bad.commit("ignore", {IGNORE_FILE: text("# list", entry)}, day(5))
    good_writer = builder(tmp_path)
    _, good_wrapper, good_head = rewrapped(good_writer)

    status, rows, summary = label(tmp_path, [("acme/bad", head, ignored), (NAME, good_head, [])])

    assert status != 0
    assert {row["repository"] for row in rows} == {NAME}
    assert inducing(rows) == {good_wrapper}
    # A line that is not a full SHA is named by its number: its text could be anything.
    named = f"{IGNORE_FILE} line 2" if place == "short SHA in the file" else UNKNOWN
    assert summary["repositories"][0] == {
        "repository": "acme/bad",
        "error": "UNKNOWN_REVISION",
        "unknown_revisions": [named],
    }


def test_a_file_that_cannot_be_blamed_does_not_stop_the_others(tmp_path: Path) -> None:
    repo = builder(tmp_path)
    start(repo)
    first = text("one();")
    repo.commit("add a", {"server/a.ts": first}, day(2))
    repo.commit("extend a", {"server/a.ts": text("one();", "two(1);")}, day(3))
    b_writer = repo.commit("add b", {"server/b.ts": text("three(1);")}, day(4))
    fix = repo.commit(
        "fix: both",
        {"server/a.ts": text("one();", "two(2);"), "server/b.ts": text("three(2);")},
        day(5),
    )
    # Break the history of a.ts: its first version, which only blame needs, is lost.
    sha = hashlib.sha1(f"blob {len(first)}\0{first}".encode()).hexdigest()
    lost = repo.path / "objects" / sha[:2] / sha[2:]
    lost.chmod(0o600)  # Git writes objects read-only, which Windows will not delete
    lost.unlink()

    rows, summary = run(tmp_path, fix)

    assert inducing(rows) == {b_writer}
    [counts] = summary["repositories"]
    assert counts["blame_failures"] == 1
    assert counts["blame_failed"] == [{"fix_sha": fix, "path": "server/a.ts"}]

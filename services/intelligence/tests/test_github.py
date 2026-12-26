"""Fixes found by the issues they close (spec, "Bug-fix commits"), and the issue's date."""

from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
from dataset_run import NAME, builder, run, text
from fake_github import FakeGitHub, issue, pull
from repo_builder import RepoBuilder

from cs_intelligence.dataset.rules import closing_references

LATE = "2025-12-01T00:00:00Z"
FAULTY = "export const total = (a: number, b: number) => a - b;"
FIXED = "export const total = (a: number, b: number) => a + b;"
CART = "export const cart: string[] = [];"


def day(number: int) -> datetime:
    return datetime(2025, 1, number, tzinfo=UTC)


def github(monkeypatch: pytest.MonkeyPatch, fake: FakeGitHub) -> FakeGitHub:
    monkeypatch.setattr("cs_intelligence.dataset.github.post", fake)
    return fake


def faulty(folder: Path) -> tuple[RepoBuilder, str]:
    """A repository whose last commit wrote a faulty line."""
    repo = builder(folder)
    repo.commit("start", {"server/a.ts": text(CART)}, day(1))
    return repo, repo.commit("add total", {"server/a.ts": text(CART, FAULTY)}, day(2))


def fixing(repo: RepoBuilder, message: str) -> str:
    return repo.commit(message, {"server/a.ts": text(CART, FIXED)}, day(5))


def fixes(rows: list[dict[str, Any]]) -> dict[str, list[tuple[str, str]]]:
    """For each defect-inducing commit, its fixes and how each was found."""
    return {
        row["head_sha"]: list(zip(row["fix_shas"], row["label_source"], strict=True))
        for row in rows
        if row["label"]
    }


@pytest.mark.parametrize("label", ["bug", "Bug", "type: bug", "kind/bug", "confirmed bugs"])
def test_closing_a_bug_issue_makes_a_fix(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, label: str
) -> None:
    repo, writer = faulty(tmp_path)
    fix = fixing(repo, "rework total")
    github(monkeypatch, FakeGitHub([issue(7, LATE, "ui", label)], [pull(9, fix, fix, [7])]))

    rows, _ = run(tmp_path, fix)

    assert fixes(rows) == {writer: [(fix, "issue")]}


@pytest.mark.parametrize("label", ["enhancement", "debug", "not a bug", "Not A Bug"])
def test_another_label_does_not(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, label: str
) -> None:
    repo, _ = faulty(tmp_path)
    fix = fixing(repo, "rework total")
    github(monkeypatch, FakeGitHub([issue(7, LATE, label)], [pull(9, fix, fix, [7])]))

    rows, summary = run(tmp_path, fix)

    assert fixes(rows) == {}
    assert summary["repositories"][0]["fixes"] == 0


@pytest.mark.parametrize(
    ("message", "source"),
    [
        ("rework total, closes #7", "issue"),
        ("fix total", "message"),
        ("fixes #7", "both"),
    ],
)
def test_how_a_fix_was_found(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, message: str, source: str
) -> None:
    repo, writer = faulty(tmp_path)
    fix = fixing(repo, message)
    github(monkeypatch, FakeGitHub([issue(7, LATE, "bug")]))

    rows, _ = run(tmp_path, fix)

    assert fixes(rows) == {writer: [(fix, source)]}


@pytest.mark.parametrize(
    "message",
    [
        "close #7",
        "Closes: #7",
        "closed GH-7",
        "resolve #7",
        "RESOLVES #7",
        "resolved acme/shop#7",
        "fix https://github.com/acme/shop/issues/7",
        "it\n\nFixed Acme/Shop#7.",
    ],
)
def test_githubs_closing_keywords(message: str) -> None:
    assert closing_references(message, {"acme/shop"}) == {7}


@pytest.mark.parametrize(
    "message",
    ["see #7", "closes 7", "discloses #7", "closes #7a", "fixes other/shop#7", "closing #7"],
)
def test_other_mentions_close_nothing(message: str) -> None:
    assert closing_references(message, {"acme/shop"}) == set()


def test_each_issue_needs_its_own_keyword() -> None:
    assert closing_references("closes #7, #8 and fixes #9", {"acme/shop"}) == {7, 9}


def test_the_repository_may_go_by_the_name_github_now_gives_it(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    repo, writer = faulty(tmp_path)
    fix = fixing(repo, "rework total, closes acme-ai/shop#7")
    github(monkeypatch, FakeGitHub([issue(7, LATE, "bug")], name="acme-ai/shop"))

    rows, _ = run(tmp_path, fix)

    assert fixes(rows) == {writer: [(fix, "issue")]}


def test_an_issue_of_another_repository_or_a_missing_number_closes_nothing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    repo, _ = faulty(tmp_path)
    fix = fixing(repo, "rework total, closes #8")
    other = pull(9, fix, fix, [7], closes_in="R_other")
    github(monkeypatch, FakeGitHub([issue(7, LATE, "bug")], [other]))

    rows, _ = run(tmp_path, fix)

    assert fixes(rows) == {}


def test_a_commit_made_after_the_issue_did_not_bring_the_bug(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    repo, writer = faulty(tmp_path)
    # The issue was created on 3 January; this line was written on the 4th.
    later = repo.commit("add tax", {"server/b.ts": text("export const tax = 1;")}, day(4))
    fix = repo.commit(
        "rework",
        {"server/a.ts": text(CART, FIXED), "server/b.ts": text("export const tax = 2;")},
        day(5),
    )
    github(
        monkeypatch,
        FakeGitHub(
            [issue(7, "2025-01-03T00:00:00Z", "bug"), issue(8, LATE, "bug")],
            [pull(9, fix, fix, [8, 7])],
        ),
    )

    rows, _ = run(tmp_path, fix)

    assert fixes(rows) == {writer: [(fix, "issue")]}
    assert later in {row["head_sha"] for row in rows}


def three_commits(folder: Path) -> tuple[list[str], str]:
    """Three commits of one pull request, each with one faulty line, on top of `writer`."""
    repo, writer = faulty(folder)
    lines = [CART, FIXED]
    shas = []
    for number, line in enumerate(("one();", "two();", "three();"), 3):
        lines.append(line)
        shas.append(repo.commit(f"step {number}", {"server/a.ts": text(*lines)}, day(number)))
    return shas, writer


def test_a_rebased_pull_request_gives_no_commit_its_closing_link(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    shas, _ = three_commits(tmp_path)
    merged = pull(9, shas[-1], shas[-1], [7], commits=3)
    # The parent of the last commit belongs to the pull request too.
    github(monkeypatch, FakeGitHub([issue(7, LATE, "bug")], [merged], {shas[1]: [9]}))

    rows, summary = run(tmp_path, shas[-1])

    assert fixes(rows) == {}
    assert summary["repositories"][0]["fixes"] == 0


def test_a_squashed_pull_request_does(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    repo, writer = faulty(tmp_path)
    fix = fixing(repo, "rework total (#9)")
    merged = pull(9, fix, "f" * 40, [7], commits=3)
    github(monkeypatch, FakeGitHub([issue(7, LATE, "bug")], [merged], {writer: [4]}))

    rows, _ = run(tmp_path, fix)

    assert fixes(rows) == {writer: [(fix, "issue")]}


def test_a_merge_commit_gives_its_link_only_to_a_single_commit(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    repo, writer = faulty(tmp_path)
    landed = fixing(repo, "rework total")
    other = repo.commit("add b", {"server/b.ts": "b();\n"}, day(6))
    merge = repo.commit("merge", {}, day(7), merge=landed)
    issues = [issue(7, LATE, "bug")]

    github(monkeypatch, FakeGitHub(issues, [pull(9, merge, landed, [7], commits=1)]))
    one, _ = run(tmp_path, merge)
    (tmp_path / "out" / "cache" / NAME / f"{merge}.jsonl").unlink()
    github(monkeypatch, FakeGitHub(issues, [pull(9, merge, other, [7], commits=3)]))
    several, _ = run(tmp_path, merge)

    assert fixes(one) == {writer: [(landed, "issue")]}
    assert fixes(several) == {}


def test_an_unmerged_pull_request_gives_nothing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    repo, _ = faulty(tmp_path)
    fix = fixing(repo, "rework total")
    closed = pull(9, None, fix, [7], state="CLOSED")
    github(monkeypatch, FakeGitHub([issue(7, LATE, "bug")], [closed]))

    rows, _ = run(tmp_path, fix)

    assert fixes(rows) == {}


def test_every_page_is_read_and_a_second_run_asks_nothing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    repo, writer = faulty(tmp_path)
    fix = fixing(repo, "rework total")
    fake = FakeGitHub(
        [issue(1, LATE, "ui"), issue(7, LATE, "bug")],
        [pull(2, "a" * 40, "b" * 40, []), pull(9, fix, fix, [7])],
        page=1,
    )
    github(monkeypatch, fake)

    first, _ = run(tmp_path, fix)
    asked = len(fake.tokens)
    written = (tmp_path / "out" / "labels.jsonl").read_bytes()
    monkeypatch.delenv("GITHUB_TOKEN")
    run(tmp_path, fix)

    assert fixes(first) == {writer: [(fix, "issue")]}
    # The repository, two pages of issues and two of pull requests.
    assert (asked, len(fake.tokens)) == (5, 5)
    assert set(fake.tokens) == {"test-token"}
    assert (tmp_path / "out" / "labels.jsonl").read_bytes() == written

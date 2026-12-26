"""Which repositories are accepted (SRS §4.6.1), and which clones are read at all."""

import json
from datetime import UTC, datetime
from pathlib import Path

import pytest
from dataset_run import NAME, builder, label
from repo_builder import RepoBuilder

from cs_intelligence.dataset.repositories import TooFewRepositories, require_enough_for_sampling

DAY = datetime(2025, 1, 1, tzinfo=UTC)
UNKNOWN = "0123456789" * 4


def manifests(client: list[str], server: list[str]) -> dict[str, str | None]:
    """The client's packages are development dependencies, as with a bundled front end."""
    return {
        "client/package.json": json.dumps({"devDependencies": {name: "1" for name in client}}),
        "server/package.json": json.dumps({"dependencies": {name: "1" for name in server}}),
        "broken/package.json": "{ not JSON",
    }


def mern(folder: Path, name: str, commits: int, server: list[str]) -> tuple[RepoBuilder, str]:
    """A repository whose first commit holds only manifests, then `commits` on a code file."""
    repo = builder(folder, name)
    repo.commit("start", manifests(["react"], server), DAY)
    return repo, repo.commit_series(commits, "server/a.ts", DAY)


def test_only_a_repository_that_meets_every_condition_is_labelled(tmp_path: Path) -> None:
    _, good = mern(tmp_path, "acme/good", 300, ["express", "mongoose"])
    _, no_express = mern(tmp_path, "acme/no-express", 300, ["mongodb"])
    short, last = mern(tmp_path, "acme/short", 299, ["express", "mongodb"])
    # Neither a merge nor a commit without a supported file makes 300.
    short.commit("merge", {"server/b.ts": "b();\n"}, DAY, merge=last)
    head = short.commit("describe", {"README.md": "Shop\n"}, DAY)
    _, unlicensed = mern(tmp_path, "acme/unlicensed", 300, ["express", "mongoose"])

    status, rows, summary = label(
        tmp_path,
        [
            ("acme/good", good, []),
            ("acme/no-express", no_express, []),
            ("acme/short", head, []),
            ("acme/unlicensed", unlicensed, []),
        ],
        unlicensed=["acme/unlicensed"],
    )

    assert status == 0
    assert {row["repository"] for row in rows} == {"acme/good"}
    accepted, *rejected = summary["repositories"]
    assert accepted["repository"] == "acme/good"
    assert accepted["eligible"] == 300
    assert rejected == [
        {"repository": "acme/no-express", "rejected": ["NO_EXPRESS"]},
        {"repository": "acme/short", "rejected": ["TOO_FEW_COMMITS"]},
        {"repository": "acme/unlicensed", "rejected": ["NO_LICENCE"]},
    ]
    with pytest.raises(TooFewRepositories, match="TOO_FEW_REPOSITORIES.*1 of 3"):
        require_enough_for_sampling(summary)


def test_every_failed_condition_is_named(tmp_path: Path) -> None:
    repo = builder(tmp_path)
    head = repo.commit("start", {"server/a.ts": "a();\n"}, DAY)

    status, rows, summary = label(tmp_path, [(NAME, head, [])], unlicensed=[NAME])

    assert (status, rows) == (0, [])
    assert summary["repositories"][0]["rejected"] == [
        "NO_REACT",
        "NO_EXPRESS",
        "NO_MONGODB",
        "TOO_FEW_COMMITS",
        "NO_LICENCE",
    ]


def test_three_accepted_repositories_are_enough_for_sampling() -> None:
    accepted = {"eligible": 1}

    require_enough_for_sampling({"repositories": [accepted, accepted, accepted]})
    with pytest.raises(TooFewRepositories):
        require_enough_for_sampling(
            {"repositories": [accepted, accepted, {"rejected": ["NO_LICENCE"]}]}
        )


@pytest.mark.parametrize("option", ["--depth=1", "--filter=blob:none"])
def test_a_shallow_or_partial_clone_is_not_read(tmp_path: Path, option: str) -> None:
    source = RepoBuilder(tmp_path / "source.git")
    source.commit("add", {"server/a.ts": "a();\n"}, DAY)
    head = source.commit("fix: a", {"server/a.ts": "b();\n"}, DAY)
    clone = tmp_path / "clones" / NAME
    clone.parent.mkdir(parents=True)
    source.clone_to(clone, option)

    status, rows, summary = label(tmp_path, [(NAME, head, [])])

    assert status != 0
    assert rows == []
    assert summary["repositories"] == [{"repository": NAME, "error": "SHALLOW_CLONE"}]


def test_a_pinned_head_that_is_not_in_the_clone_stops_that_repository(tmp_path: Path) -> None:
    builder(tmp_path).commit("start", {"server/a.ts": "a();\n"}, DAY)

    status, rows, summary = label(tmp_path, [(NAME, UNKNOWN, [])])

    assert status != 0
    assert rows == []
    assert summary["repositories"] == [
        {"repository": NAME, "error": "UNKNOWN_REVISION", "unknown_revisions": [UNKNOWN]}
    ]

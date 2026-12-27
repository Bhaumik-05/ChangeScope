"""Failed lookups, the rate limit and interrupted runs (spec, "Bug-fix commits"; AC10, AC24)."""

import io
import json
import urllib.error
import urllib.request
from datetime import UTC, datetime
from email.message import Message
from pathlib import Path
from typing import Any

import pytest
from dataset_run import NAME, builder, label, text
from fake_github import FakeGitHub, issue, pull

from cs_intelligence.dataset.blame import blame as real
from cs_intelligence.dataset.github import GitHubError, post

LATE = "2025-12-01T00:00:00Z"
BLAME = "cs_intelligence.dataset.labels.blame"


def day(number: int) -> datetime:
    return datetime(2025, 1, number, tzinfo=UTC)


def history(folder: Path) -> dict[str, str]:
    """`one` and `two` write a faulty line each. `fix` is found by its message, `rework` only by
    the bug issue that its pull request closes."""
    repo = builder(folder)
    shas = {"start": repo.commit("start", {"server/start.ts": "export {};\n"}, day(1))}
    shas["one"] = repo.commit("add one", {"server/a.ts": text("one(1);")}, day(2))
    shas["two"] = repo.commit("add two", {"server/b.ts": text("two(1);")}, day(3))
    shas["fix"] = repo.commit("fix: one", {"server/a.ts": text("one(2);")}, day(4))
    shas["rework"] = repo.commit("rework two", {"server/b.ts": text("two(2);")}, day(5))
    return shas


def github(monkeypatch: pytest.MonkeyPatch, shas: dict[str, str], **options: Any) -> FakeGitHub:
    pulls = [
        pull(8, shas["one"], shas["one"], []),
        pull(9, shas["rework"], shas["rework"], [7]),
    ]
    fake = FakeGitHub([issue(7, LATE, "bug")], pulls, **options)
    monkeypatch.setattr("cs_intelligence.dataset.github.post", fake)
    return fake


def labelled(folder: Path, head: str, *options: str) -> tuple[int, set[str], dict[str, Any]]:
    """Exit code, the defect-inducing commits and the repository's summary."""
    status, rows, summary = label(folder, [(NAME, head, [])], options=options)
    return status, {r["head_sha"] for r in rows if r["label"]}, summary["repositories"][0]


def written(folder: Path) -> set[str]:
    return {path.name for path in (folder / "out").glob("labels*")}


def clean_run(folder: Path, monkeypatch: pytest.MonkeyPatch) -> bytes:
    """The label file of a run that nothing disturbed, over the same history."""
    shas = history(folder / "clean")
    github(monkeypatch, shas)
    status, _, _ = labelled(folder / "clean", shas["rework"])
    assert status == 0
    return (folder / "clean" / "out" / "labels.jsonl").read_bytes()


def test_without_a_token_or_a_cache_the_labels_are_partial(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    shas = history(tmp_path)
    fake = github(monkeypatch, shas)
    monkeypatch.delenv("GITHUB_TOKEN")

    status, inducing, summary = labelled(tmp_path, shas["rework"])

    assert status != 0
    assert fake.asked == []
    assert written(tmp_path) == {"labels.partial"}
    # The fix by message is still found. Every commit that could be a fix is unknown.
    assert inducing == {shas["one"]}
    assert summary["issue_unknown"] == 4
    assert "ISSUE_UNKNOWN for 4 commits: no GitHub token" in capsys.readouterr().err

    status, inducing, summary = labelled(tmp_path, shas["rework"], "--accept-unknowns")

    assert status == 0
    assert written(tmp_path) == {"labels.jsonl"}
    assert inducing == {shas["one"]}
    assert summary["issue_unknown"] == 4


def test_after_a_rate_limit_the_next_run_asks_only_for_what_is_missing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    expected = clean_run(tmp_path, monkeypatch)
    shas = history(tmp_path)
    github(monkeypatch, shas, page=1, fails={"Pulls": 1})

    status, inducing, summary = labelled(tmp_path, shas["rework"])

    assert status != 0
    assert written(tmp_path) == {"labels.partial"}
    assert inducing == {shas["one"]}
    # The first page named the pull request of `one`; the other three have none yet.
    assert summary["issue_unknown"] == 3
    assert "GitHub rate limit" in capsys.readouterr().err

    fake = github(monkeypatch, shas, page=1)
    status, inducing, summary = labelled(tmp_path, shas["rework"])

    assert status == 0
    assert fake.asked == ["Pulls"]
    assert written(tmp_path) == {"labels.jsonl"}
    assert inducing == {shas["one"], shas["two"]}
    assert summary["issue_unknown"] == 0
    assert (tmp_path / "out" / "labels.jsonl").read_bytes() == expected


def test_a_failed_issue_lookup_leaves_the_commits_that_need_it_unknown(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    shas = history(tmp_path)
    github(monkeypatch, shas, fails={"Issues": 0})

    status, _, summary = labelled(tmp_path, shas["rework"])

    assert status != 0
    assert written(tmp_path) == {"labels.partial"}
    assert summary["issue_unknown"] == 4


def test_a_failed_parent_lookup_leaves_only_that_commit_unknown(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    shas = history(tmp_path)
    squashed = pull(9, shas["rework"], "f" * 40, [7], commits=3)
    fake = FakeGitHub([issue(7, LATE, "bug")], [squashed], fails={"Parents": 0})
    monkeypatch.setattr("cs_intelligence.dataset.github.post", fake)

    status, inducing, summary = labelled(tmp_path, shas["rework"])

    assert status != 0
    assert inducing == {shas["one"]}
    assert summary["issue_unknown"] == 1


def test_an_interrupted_run_resumes_to_the_same_bytes(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    expected = clean_run(tmp_path, monkeypatch)
    shas = history(tmp_path)
    github(monkeypatch, shas)
    blamed: list[str] = []

    def interrupted(*args: Any) -> dict[int, str]:
        if blamed:
            raise KeyboardInterrupt
        blamed.append(args[2])
        return real(*args)

    with monkeypatch.context() as patch:
        patch.setattr(BLAME, interrupted)
        with pytest.raises(KeyboardInterrupt):
            labelled(tmp_path, shas["rework"])
    assert written(tmp_path) == set()

    # The interruption also cut the last line of a cache file in the middle.
    cache = tmp_path / "out" / "cache" / NAME
    for file in cache.glob("*.jsonl"):
        file.write_bytes(file.read_bytes() + b'{"type":"tr')

    again: list[str] = []

    def counted(*args: Any) -> dict[int, str]:
        again.append(args[2])
        return real(*args)

    monkeypatch.setattr(BLAME, counted)
    status, _, _ = labelled(tmp_path, shas["rework"])

    assert status == 0
    # The fix traced before the interruption is not traced again.
    assert len(blamed) == len(again) == 1
    assert blamed != again
    assert (tmp_path / "out" / "labels.jsonl").read_bytes() == expected
    for file in cache.glob("*.jsonl"):
        for line in file.read_bytes().splitlines():
            json.loads(line)


@pytest.mark.parametrize(
    ("status", "body", "cause"),
    [
        (403, b"", "GitHub rate limit"),
        (429, b"", "GitHub rate limit"),
        (200, b'{"errors":[{"type":"RATE_LIMITED"}]}', "GitHub rate limit"),
        (200, b'{"errors":[{"type":"NOT_FOUND"}]}', "GitHub request failed"),
        (502, b"", "GitHub request failed"),
        (200, b"not JSON", "GitHub request failed"),
    ],
)
def test_why_a_request_failed(
    monkeypatch: pytest.MonkeyPatch, status: int, body: bytes, cause: str
) -> None:
    def urlopen(request: urllib.request.Request, timeout: float) -> io.BytesIO:
        if status != 200:
            raise urllib.error.HTTPError(request.full_url, status, "no", Message(), None)
        return io.BytesIO(body)

    monkeypatch.setattr(urllib.request, "urlopen", urlopen)

    with pytest.raises(GitHubError) as error:
        post("query", {}, "test-token")

    assert error.value.cause == cause

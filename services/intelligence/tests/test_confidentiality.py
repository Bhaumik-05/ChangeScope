"""No token, person, message, issue or pull request text, or source leaves a run (AC12).

Marker strings stand for each of them. Every file a run writes, the cache included, and everything
it prints are searched for every marker. The runs go through the real `post`, against answers that
hold more than was asked for.
"""

import hashlib
import io
import json
import logging
import urllib.error
import urllib.request
from datetime import UTC, datetime
from email.message import Message
from pathlib import Path
from typing import Any

import pytest
import repo_builder
from dataset_run import NAME, builder, label, text
from fake_github import FakeGitHub, issue, pull
from repo_builder import RepoBuilder

from cs_intelligence.dataset.github import post

TOKEN = "MARKERTOKEN"
AUTHOR = "MARKERAUTHOR"
EMAIL = "markeremail@changescope.invalid"
MESSAGE = "MARKERMESSAGE"
ISSUE_TEXT = "MARKERISSUE"
PULL_TEXT = "MARKERPULL"
SOURCE = "MARKERSOURCE"
MARKERS = (TOKEN, AUTHOR, EMAIL, MESSAGE, ISSUE_TEXT, PULL_TEXT, SOURCE)

LATE = "2025-12-01T00:00:00Z"
DAY = datetime(2025, 1, 1, tzinfo=UTC)


@pytest.fixture(autouse=True)
def marked_people_and_token(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(repo_builder, "NAME", AUTHOR)
    monkeypatch.setattr(repo_builder, "EMAIL", EMAIL)
    monkeypatch.setenv("GITHUB_TOKEN", TOKEN)
    monkeypatch.setattr("cs_intelligence.dataset.github.post", post)


def code(value: int) -> str:
    return text(f'export const value = "{SOURCE} {value}";')


def history(folder: Path, name: str = NAME) -> tuple[RepoBuilder, str, str]:
    """An accepted repository with a fix by message and by issue. Returns it, the fix and head."""
    repo = builder(folder, name)
    packages = dict.fromkeys(("react", "express", "mongoose"), "1")
    manifest = {"description": SOURCE, "dependencies": packages}
    repo.commit(
        f"start {MESSAGE}",
        {"package.json": json.dumps(manifest), "server/a.ts": code(0), "server/b.ts": code(0)},
        DAY,
    )
    repo.commit_series(300, "server/series.ts", DAY)
    repo.commit(f"add {MESSAGE}", {"server/a.ts": code(1)}, DAY)
    repo.commit(f"more {MESSAGE}", {"server/b.ts": code(1)}, DAY)
    fix = repo.commit(f"fix: {MESSAGE}, closes #7", {"server/a.ts": code(2)}, DAY)
    head = repo.commit(f"rework {MESSAGE} (#9)", {"server/b.ts": code(2)}, DAY)
    return repo, fix, head


def answers(head: str) -> FakeGitHub:
    """What GitHub holds: more than the builder asks for, all of it marked."""
    reported: dict[str, Any] = issue(7, LATE, "bug")
    reported |= {"title": ISSUE_TEXT, "body": ISSUE_TEXT, "author": {"login": AUTHOR}}
    squashed: dict[str, Any] = pull(9, head, "f" * 40, [7], commits=2)
    squashed |= {"title": PULL_TEXT, "body": PULL_TEXT, "author": {"email": EMAIL}}
    return FakeGitHub([reported], [squashed])


def serve(
    monkeypatch: pytest.MonkeyPatch, fake: FakeGitHub, status: int = 200, after: int = 99
) -> None:
    """Answers `after` requests from `fake`, then fails with marked error text."""
    requests: list[object] = []
    secret = " ".join(MARKERS)

    def urlopen(request: urllib.request.Request, timeout: float) -> io.BytesIO:
        assert request.get_header("Authorization") == f"bearer {TOKEN}"
        requests.append(request)
        if len(requests) > after:
            if status != 200:
                body = io.BytesIO(secret.encode())
                raise urllib.error.HTTPError(request.full_url, status, secret, Message(), body)
            errors = [{"type": "NOT_FOUND", "message": secret}]
            return io.BytesIO(json.dumps({"errors": errors}).encode())
        assert isinstance(request.data, bytes)
        asked = json.loads(request.data)
        data = fake(asked["query"], asked["variables"], TOKEN)
        return io.BytesIO(json.dumps({"data": data}).encode())

    monkeypatch.setattr(urllib.request, "urlopen", urlopen)


def assert_nothing_marked(
    folder: Path, capfd: pytest.CaptureFixture[str], caplog: pytest.LogCaptureFixture
) -> str:
    """Returns what was printed."""
    terminal = capfd.readouterr()
    printed = terminal.out + terminal.err
    seen = {"terminal": printed, "log": caplog.text}
    for path in sorted((folder / "out").rglob("*")):
        if path.is_file():
            seen[str(path.relative_to(folder))] = path.read_bytes().decode(errors="replace")
    for place, content in seen.items():
        for marker in MARKERS:
            assert marker.casefold() not in content.casefold(), f"{marker} in {place}"
    return printed


def test_a_full_run_keeps_nothing_confidential(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capfd: pytest.CaptureFixture[str],
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    _, fix, head = history(tmp_path)
    serve(monkeypatch, answers(head))

    status, rows, summary = label(tmp_path, [(NAME, head, [])])

    # The run did reach the marked issue and pull request.
    assert status == 0
    assert {sha for row in rows for sha in row["fix_shas"]} == {fix, head}
    assert summary["repositories"][0]["issue_unknown"] == 0
    assert list((tmp_path / "out" / "cache" / NAME).glob("*.jsonl"))
    assert_nothing_marked(tmp_path, capfd, caplog)


def test_a_failing_run_keeps_nothing_confidential(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capfd: pytest.CaptureFixture[str],
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    repo, _, head = history(tmp_path)
    # Blame fails: the first version of a fixed file is lost.
    lost = repo.path / "objects"
    sha = hashlib.sha1(f"blob {len(code(0))}\0{code(0)}".encode()).hexdigest()
    (lost / sha[:2] / sha[2:]).chmod(0o600)
    (lost / sha[:2] / sha[2:]).unlink()
    # Another repository lists a line that is no SHA.
    other, _, _ = history(tmp_path, "acme/other")
    listing = text(f"# {SOURCE}", f"{MESSAGE} {EMAIL}")
    bad = other.commit("list", {".git-blame-ignore-revs": listing}, DAY)
    # GitHub answers the first request, then reports an error.
    serve(monkeypatch, answers(head), after=1)

    status, _, summary = label(tmp_path, [(NAME, head, []), ("acme/other", bad, [])])

    assert status != 0
    failed, partial = summary["repositories"]
    assert failed["error"] == "UNKNOWN_REVISION"
    assert partial["blame_failures"] > 0
    assert partial["issue_unknown"] > 0
    printed = assert_nothing_marked(tmp_path, capfd, caplog)
    assert "UNKNOWN_REVISION" in printed and "ISSUE_UNKNOWN" in printed


def test_a_rate_limited_run_keeps_nothing_confidential(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capfd: pytest.CaptureFixture[str],
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.DEBUG)
    _, _, head = history(tmp_path)
    serve(monkeypatch, answers(head), status=403, after=2)

    status, _, _ = label(tmp_path, [(NAME, head, [])])

    assert status != 0
    assert "GitHub rate limit" in assert_nothing_marked(tmp_path, capfd, caplog)

"""No test uses the network or the developer's token, and test repositories are accepted."""

import pytest
from fake_github import FakeGitHub


@pytest.fixture(autouse=True)
def github_without_issues(monkeypatch: pytest.MonkeyPatch) -> None:
    """A test that needs issues or pull requests replaces this with its own answers."""
    monkeypatch.setattr("cs_intelligence.dataset.github.post", FakeGitHub())
    monkeypatch.setenv("GITHUB_TOKEN", "test-token")


@pytest.fixture(autouse=True)
def small_repositories_are_accepted(
    request: pytest.FixtureRequest, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Not where acceptance itself runs: its own tests, and the confidentiality runs."""
    if request.path.name not in ("test_repositories.py", "test_confidentiality.py"):
        monkeypatch.setattr("cs_intelligence.dataset.labels.rejections", lambda *_: [])

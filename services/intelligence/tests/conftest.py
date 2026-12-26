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
    """Everywhere but in test_repositories.py, which tests acceptance itself."""
    if request.path.name != "test_repositories.py":
        monkeypatch.setattr("cs_intelligence.dataset.labels.rejections", lambda *_: [])

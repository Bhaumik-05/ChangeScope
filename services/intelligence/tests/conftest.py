"""The test repositories are a few commits long, far below what SRS §4.6.1 accepts."""

import pytest


@pytest.fixture(autouse=True)
def small_repositories_are_accepted(
    request: pytest.FixtureRequest, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Everywhere but in test_repositories.py, which tests acceptance itself."""
    if request.path.name != "test_repositories.py":
        monkeypatch.setattr("cs_intelligence.dataset.labels.rejections", lambda *_: [])

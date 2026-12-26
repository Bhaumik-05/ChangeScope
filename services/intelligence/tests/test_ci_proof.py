"""Temporary: shows that a failing test turns CI red. Reverted in the next commit."""


def test_ci_turns_red() -> None:
    assert 1 + 1 == 3

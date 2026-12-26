"""A message marks a fix only by a whole word, in any case (spec, "Bug-fix commits")."""

import pytest

from cs_intelligence.dataset.rules import DEFAULT_FIX_WORDS, has_fix_word


@pytest.mark.parametrize(
    "message",
    [
        "fix total",
        "Fixes the total",
        "total FIXED",
        "a bug in the total",
        "two bugs",
        "bugfix: total",
        "HotFix for login",
        "fix: total",
        "fix(api): total",
        "bug-fix",
        "tidy up\n\nThis also fixes the total.",
    ],
)
def test_a_whole_fix_word_counts(message: str) -> None:
    assert has_fix_word(message, DEFAULT_FIX_WORDS)


@pytest.mark.parametrize(
    "message",
    [
        "prefix the path",
        "add fixtures",
        "debug the total",
        "suffix",
        "fixing the total",
        "add BugReport page",
        "rename fix_total",
        "",
    ],
)
def test_a_word_that_only_contains_one_does_not(message: str) -> None:
    assert not has_fix_word(message, DEFAULT_FIX_WORDS)


def test_the_words_are_the_configured_ones() -> None:
    assert has_fix_word("repair the total", ("repair",))
    assert not has_fix_word("fix the total", ("repair",))
    # No word at all matches nothing, not everything.
    assert not has_fix_word("fix the total", ())

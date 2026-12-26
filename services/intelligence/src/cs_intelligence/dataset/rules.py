"""Which commits count, decided from their history alone."""

import re

DEFAULT_FIX_WORDS = ("fix", "fixes", "fixed", "bug", "bugs", "bugfix", "hotfix")


def has_fix_word(message: str, words: tuple[str, ...]) -> bool:
    """Whether the message holds one of the words as a whole word, in any case."""
    if not words:
        return False
    pattern = rf"\b(?:{'|'.join(map(re.escape, words))})\b"
    return re.search(pattern, message, re.IGNORECASE) is not None

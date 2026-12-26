"""The lines of the parent that a change removed or changed, and that SZZ should blame.

Comments are found by parsing, not by patterns: `//` also occurs in URLs and template strings.
"""

import re
from collections.abc import Iterator
from dataclasses import dataclass, field
from pathlib import PurePosixPath

import tree_sitter_css
import tree_sitter_html
import tree_sitter_javascript
import tree_sitter_typescript
from tree_sitter import Language, Node, Parser

from cs_intelligence.dataset.git import Git
from cs_intelligence.dataset.history import Change
from cs_intelligence.dataset.rules import counts_for_szz

_REGULAR = {"100644", "100755"}
# `@@ -start[,count] +start[,count] @@`, where a count of 1 is left out.
_HUNK = re.compile(rb"^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@", re.MULTILINE)

_JAVASCRIPT = Parser(Language(tree_sitter_javascript.language()))
_PARSERS = {
    ".js": _JAVASCRIPT,
    ".jsx": _JAVASCRIPT,
    ".ts": Parser(Language(tree_sitter_typescript.language_typescript())),
    ".tsx": Parser(Language(tree_sitter_typescript.language_tsx())),
    ".css": Parser(Language(tree_sitter_css.language())),
    ".html": Parser(Language(tree_sitter_html.language())),
}
# The HTML grammar leaves scripts and styles as raw text, so they are parsed on their own.
_EMBEDDED = {"script_element": ".js", "style_element": ".css"}


@dataclass(frozen=True)
class FileDiff:
    blame: set[int] = field(default_factory=set)
    """Line numbers in the old file that hold code and that the change removed or changed."""
    removed: bool = False
    added: bool = False


def diff_file(git: Git, change: Change) -> FileDiff:
    """Nothing for a test file, a generated file or an unsupported one."""
    path = change.new_path if change.status == "A" else change.old_path
    mode = change.new_mode if change.status == "A" else change.old_mode
    if mode not in _REGULAR or not counts_for_szz(path):
        return FileDiff()
    if change.status == "A":
        return FileDiff(added=bool(_blob(git, change.new_blob)))
    if change.status != "D" and (
        change.new_mode not in _REGULAR or change.old_blob == change.new_blob
    ):
        return FileDiff()

    old = without_comments(_blob(git, change.old_blob), PurePosixPath(change.old_path).suffix)
    if change.status == "D":
        return FileDiff({n for n, line in enumerate(old, 1) if line.strip()}, removed=True)

    new = without_comments(_blob(git, change.new_blob), PurePosixPath(change.new_path).suffix)
    diff = git.run(
        "diff",
        "--unified=0",
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
        "--no-indent-heuristic",
        change.old_blob,
        change.new_blob,
    )
    blame: set[int] = set()
    removed = added = False
    for hunk in _HUNK.findall(diff):
        old_start, old_count, new_start, new_count = (int(value or 1) for value in hunk)
        removed |= old_count > 0
        added |= new_count > 0
        before = old[old_start - 1 : old_start - 1 + old_count]
        after = new[new_start - 1 : new_start - 1 + new_count]
        # Equal without comments and whitespace: only comments or formatting changed.
        if _squeezed(before) != _squeezed(after):
            blame.update(old_start + n for n, line in enumerate(before) if line.strip())
    return FileDiff(blame, removed, added)


def without_comments(source: bytes, suffix: str) -> list[bytes]:
    """The lines of the file with every comment blanked, so a line without code is empty."""
    text = bytearray(source.removeprefix(b"\xef\xbb\xbf"))
    for start, end in _comments(bytes(text), suffix):
        text[start:end] = re.sub(rb"[^\n]", b" ", text[start:end])
    return bytes(text).split(b"\n")


def _comments(source: bytes, suffix: str) -> Iterator[tuple[int, int]]:
    parser = _PARSERS.get(suffix)
    if parser is None:
        return
    nodes: list[Node] = [parser.parse(source).root_node]
    while nodes:
        node = nodes.pop()
        embedded = _EMBEDDED.get(node.type) if suffix == ".html" else None
        if node.type == "comment" or _is_jsx_comment(node):
            yield node.start_byte, node.end_byte
        elif embedded:
            for raw in (child for child in node.children if child.type == "raw_text"):
                for start, end in _comments(source[raw.start_byte : raw.end_byte], embedded):
                    yield raw.start_byte + start, raw.start_byte + end
        else:
            nodes.extend(node.children)


def _is_jsx_comment(node: Node) -> bool:
    """`{/* ... */}` in JSX: the braces are not part of the comment, but hold no code."""
    return (
        node.type == "jsx_expression"
        and bool(node.named_children)
        and all(child.type == "comment" for child in node.named_children)
    )


def _squeezed(lines: list[bytes]) -> bytes:
    return b"".join(b"".join(lines).split())


def _blob(git: Git, sha: str) -> bytes:
    return git.run("cat-file", "blob", sha)

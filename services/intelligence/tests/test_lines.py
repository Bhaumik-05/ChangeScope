"""Which removed lines count for SZZ (spec, "SZZ", steps 1 and 2)."""

from datetime import UTC, datetime
from pathlib import Path

import pytest
from dataset_run import builder, run, text

from cs_intelligence.dataset.lines import without_comments

# A line that ends in "  #" must hold no code once comments are gone; every other line must hold
# some. The marker is taken off before the text is parsed.
CASES = {
    "line comment": (".js", ["// total  #", "x(); // total", "  #"]),
    "block comment": (".ts", ["/* a  #", " * b  #", " */  #", "x(); /* c */", "/* d */ x();"]),
    "jsx comment": (
        ".jsx",
        [
            "const a = (",
            "  <p>",
            "    {/* note */}  #",
            "    {/* a  #",
            "    b */}  #",
            "    {}",
            "  </p>",
            ");",
        ],
    ),
    "url in a string": (".js", ['const u = "http://x.invalid";', "const v =", '  "//cdn/a.js";']),
    "template string": (".ts", ["const t = `", "// not a comment", "`;"]),
    "jsx text": (".tsx", ["const a = (", "  <p>", "    // shown on the page", "  </p>", ");"]),
    "beside a syntax error": (".js", ["// note  #", "const = ;", "/* more */  #"]),
    "css": (".css", ["/* a  #", "b */  #", "p { color: red; } /* c */", "  /* d */  #"]),
    "html": (
        ".html",
        [
            "<!-- a  #",
            "b -->  #",
            "<p>// shown</p>",
            "<script>",
            "  // c  #",
            "  go(); // d",
            "  /* e */  #",
            "</script>",
            "<style>",
            "  /* f */  #",
            "  p {}",
            "</style>",
        ],
    ),
}


@pytest.mark.parametrize(("suffix", "marked"), CASES.values(), ids=CASES.keys())
def test_comments_are_found_by_parsing(suffix: str, marked: list[str]) -> None:
    source = text(*(line.removesuffix("  #") for line in marked)).encode()

    left = without_comments(source, suffix)

    empty = {number for number, line in enumerate(left, 1) if not line.strip()}
    expected = {number for number, line in enumerate(marked, 1) if line.endswith("  #")}
    # The last item is what follows the final newline.
    assert empty == expected | {len(marked) + 1}


def day(number: int) -> datetime:
    return datetime(2025, 1, number, tzinfo=UTC)


Files = dict[str, str | None]


def labelled(folder: Path, written: Files, fixed: Files) -> tuple[list[int], int]:
    """Labels of the two commits before and of the fix, oldest first, and the add-only count.

    The first commit after the root writes `written`, with one code file so that it is eligible.
    """
    repo = builder(folder)
    repo.commit("start", {"server/start.ts": "export {};\n"}, day(1))
    writer = repo.commit("add", {"server/keep.ts": "keep();\n", **written}, day(2))
    fix = repo.commit("fix: it", fixed, day(3))
    rows, summary = run(folder, fix)
    by_sha = {row["head_sha"]: row["label"] for row in rows}
    [counts] = summary["repositories"]
    assert counts["fixes"] == 1
    return [by_sha.get(writer, 0), by_sha.get(fix, 0)], counts["fixes_only_adding_lines"]


A = "server/a.ts"
BEFORE = text("// Adds the tax.", "export function total(a: number) {", "  return a * 2;", "}")

NOTHING_TO_BLAME: dict[str, tuple[Files, Files]] = {
    "only a comment line": (
        {A: BEFORE},
        {A: BEFORE.replace("// Adds the tax.", "// Doubles it.")},
    ),
    "only a trailing comment": (
        {A: text("x(1); // once")},
        {A: text("x(1); // one time")},
    ),
    "only a blank line": ({A: text("a();", "", "b();")}, {A: text("a();", "b();")}),
    "only indentation": ({A: BEFORE}, {A: BEFORE.replace("  return", "      return")}),
    "a line wrapped in four": (
        {A: text("go(first, second);")},
        {A: text("go(", "  first,", "  second);")},
    ),
    "only a test file": (
        {"server/a.test.ts": text("expect(1);")},
        {"server/a.test.ts": text("expect(2);")},
    ),
    "only a generated file": (
        {"dist/a.js": text("a(1);")},
        {"dist/a.js": text("a(2);")},
    ),
    "only an unsupported file": (
        {"README.md": text("Shop")},
        {"README.md": text("The shop")},
    ),
}


@pytest.mark.parametrize(
    ("written", "fixed"), NOTHING_TO_BLAME.values(), ids=NOTHING_TO_BLAME.keys()
)
def test_a_change_without_code_lines_labels_nothing(
    tmp_path: Path, written: Files, fixed: Files
) -> None:
    assert labelled(tmp_path, written, fixed) == ([0, 0], 0)


def test_a_code_line_beside_a_comment_still_counts(tmp_path: Path) -> None:
    fixed = BEFORE.replace("// Adds the tax.", "// Triples it.").replace("a * 2", "a * 3")

    assert labelled(tmp_path, {A: BEFORE}, {A: fixed}) == ([1, 0], 0)


def test_a_deleted_file_is_blamed_without_its_comments(tmp_path: Path) -> None:
    repo = builder(tmp_path)
    repo.commit("start", {"server/start.ts": "export {};\n"}, day(1))
    note = repo.commit("note", {"server/a.ts": "// a note\n", "server/b.ts": "b();\n"}, day(2))
    code = repo.commit("code", {"server/a.ts": "// a note\ngo();\n"}, day(3))
    fix = repo.commit("fix: drop it", {"server/a.ts": None}, day(4))

    rows, _ = run(tmp_path, fix)

    assert {row["head_sha"]: row["label"] for row in rows} == {note: 0, code: 1, fix: 0}


ONLY_ADDS: dict[str, Files] = {
    "a line in a file": {A: BEFORE + "total(1);\n"},
    "a new file": {"server/new.ts": text("check();")},
    "beside a changed test": {A: BEFORE + "total(1);\n", "server/a.test.ts": text("expect(2);")},
}


@pytest.mark.parametrize("fixed", ONLY_ADDS.values(), ids=ONLY_ADDS.keys())
def test_a_fix_that_only_adds_lines_labels_nothing_and_is_counted(
    tmp_path: Path, fixed: Files
) -> None:
    written: Files = {A: BEFORE, "server/a.test.ts": text("expect(1);")}

    assert labelled(tmp_path, written, fixed) == ([0, 0], 1)

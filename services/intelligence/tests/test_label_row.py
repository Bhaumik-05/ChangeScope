"""Every column of a label row, and the summary of its repository, written out by hand."""

import hashlib
from datetime import UTC, datetime
from pathlib import Path

from dataset_run import NAME, builder, run, text

FAULTY = "export const total = (a: number, b: number) => a - b;"
FIXED = "export const total = (a: number, b: number) => a + b;"
CART = "export const cart: string[] = [];"
# The rules are version 1; the rest names the configured words, and the skipped commits.
RULE_VERSION = (
    "1-"
    + hashlib.sha256(
        b'{"fix_words":["bug","bugfix","bugs","fix","fixed","fixes","hotfix"],"bug_words":["bug","bugs"],'
        b'"not_bug_labels":["not a bug"],"ignore_revs":[]}'
    ).hexdigest()[:12]
)


def test_the_row_and_the_summary(tmp_path: Path) -> None:
    repo = builder(tmp_path)
    root = repo.commit("start", {"server/a.ts": text(CART)}, datetime(2025, 1, 1, tzinfo=UTC))
    changed = repo.commit(
        "add total",
        {"server/a.ts": text(CART, FAULTY), "client/b.css": "p {}\n", "README.md": "Shop\n"},
        datetime(2025, 3, 4, 5, 6, 7, tzinfo=UTC),
    )
    fix = repo.commit(
        "fix: total", {"server/a.ts": text(CART, FIXED)}, datetime(2025, 4, 1, tzinfo=UTC)
    )

    rows, summary = run(tmp_path, fix)

    assert rows[[row["head_sha"] for row in rows].index(changed)] == {
        "repository": NAME,
        "parent_sha": root,
        "head_sha": changed,
        "commit_time": "2025-03-04T05:06:07Z",
        "file_types": [".css", ".ts"],
        "label": 1,
        "label_source": ["message"],
        "fix_shas": [fix],
        "label_rule_version": RULE_VERSION,
    }
    none = {
        "MERGE_COMMIT": 0,
        "ROOT_COMMIT": 0,
        "NO_CODE_FILE": 0,
        "TOO_MANY_FILES": 0,
        "TOO_YOUNG": 0,
    }
    assert summary == {
        "notes": [
            "Labels are estimates made by SZZ.",
            (
                "A label of 0 means that no fix was traced to the commit, not that the commit has no "
                "defect. A fix can be missed, so a commit that introduced a bug can be labelled 0."
            ),
            (
                "A line moved in a block of fewer than 40 letters and digits is traced to the "
                "commit that moved it, not to the one that wrote it."
            ),
        ],
        "repositories": [
            {
                "repository": NAME,
                "eligible": 2,
                "fixes": 1,
                "fixes_only_adding_lines": 0,
                "blame_failures": 0,
                "blame_failed": [],
                "dropped_listed_commits": 0,
                "issue_unknown": 0,
                "defect_inducing": 1,
                "clean": 1,
                "class_balance": 0.5,
                "excluded": {**none, "ROOT_COMMIT": 1},
                "inducing_excluded": none,
            }
        ],
    }

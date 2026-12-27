"""Command line of the dataset builder: `python -m cs_intelligence.dataset.cli label ...`."""

import argparse
import os
import sys
from collections.abc import Sequence
from functools import partial
from pathlib import Path

from cs_intelligence.dataset.cache import Cache
from cs_intelligence.dataset.config import load_config
from cs_intelligence.dataset.git import open_git
from cs_intelligence.dataset.github import GitHub
from cs_intelligence.dataset.labels import label_repository, write_labels
from cs_intelligence.dataset.repositories import RepositoryError
from cs_intelligence.dataset.summary import failed_summary, write_summary


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="dataset")
    commands = parser.add_subparsers(dest="command", required=True)
    label = commands.add_parser("label", help="label the commits of the configured repositories")
    label.add_argument("--config", type=Path, required=True)
    label.add_argument(
        "--clones", type=Path, required=True, help="folder holding a full clone at <owner>/<name>"
    )
    label.add_argument(
        "--out", type=Path, required=True, help="folder for labels.jsonl and summary.json"
    )
    label.add_argument(
        "--cache", type=Path, help="folder for GitHub answers (default: <out>/cache)"
    )
    label.add_argument(
        "--accept-unknowns",
        action="store_true",
        help="write labels.jsonl although some GitHub lookups failed",
    )
    args = parser.parse_args(argv)
    cache = args.cache or args.out / "cache"
    token = os.environ.get("GITHUB_TOKEN")

    config = load_config(args.config)
    rows, summaries = [], []
    status = 0
    unknown = 0
    for repository in config.repositories:
        # A new pinned head needs new answers: its pull requests may not be in the old ones.
        answers = cache / repository.name / f"{repository.head}.jsonl"
        connect = partial(_connect, repository.name, token, answers)
        try:
            with open_git(args.clones / repository.name) as git:
                traces = cache / repository.name
                labelled, summary, failure = label_repository(
                    git, repository, config, connect, traces
                )
        except RepositoryError as error:
            # This repository gets no labels; the others are still labelled.
            print(f"{repository.name}: {error}", file=sys.stderr)
            labelled, summary = [], failed_summary(repository.name, error.code, error.details)
            status = 1
        for condition in summary.get("rejected", ()):
            print(f"{repository.name}: rejected: {condition}", file=sys.stderr)
        if summary.get("issue_unknown"):
            print(
                f"{repository.name}: ISSUE_UNKNOWN for {summary['issue_unknown']} commits: "
                f"{failure}. Run again to resume.",
                file=sys.stderr,
            )
            unknown += summary["issue_unknown"]
        rows += labelled
        summaries.append(summary)
    final, partial_file = args.out / "labels.jsonl", args.out / "labels.partial"
    if unknown and not args.accept_unknowns:
        status = 1
        written, stale = partial_file, final
    else:
        written, stale = final, partial_file
    write_labels(written, rows)
    # A file of the other kind is from an earlier run and no longer describes these repositories.
    stale.unlink(missing_ok=True)
    write_summary(args.out / "summary.json", summaries)
    return status


def _connect(repository: str, token: str | None, answers: Path) -> GitHub:
    return GitHub(repository, token, Cache(answers))


if __name__ == "__main__":
    sys.exit(main())

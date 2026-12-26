"""Command line of the dataset builder: `python -m cs_intelligence.dataset.cli label ...`."""

import argparse
import sys
from collections.abc import Sequence
from pathlib import Path

from cs_intelligence.dataset.config import load_config
from cs_intelligence.dataset.git import open_git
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
    args = parser.parse_args(argv)

    config = load_config(args.config)
    rows, summaries = [], []
    status = 0
    for repository in config.repositories:
        try:
            with open_git(args.clones / repository.name) as git:
                labelled, summary = label_repository(git, repository, config)
        except RepositoryError as error:
            # This repository gets no labels; the others are still labelled.
            print(f"{repository.name}: {error}", file=sys.stderr)
            labelled, summary = [], failed_summary(repository.name, error.code, error.details)
            status = 1
        for condition in summary.get("rejected", ()):
            print(f"{repository.name}: rejected: {condition}", file=sys.stderr)
        rows += labelled
        summaries.append(summary)
    write_labels(args.out / "labels.jsonl", rows)
    write_summary(args.out / "summary.json", summaries)
    return status


if __name__ == "__main__":
    sys.exit(main())

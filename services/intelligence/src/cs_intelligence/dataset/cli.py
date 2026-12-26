"""Command line of the dataset builder: `python -m cs_intelligence.dataset.cli label ...`."""

import argparse
import sys
from collections.abc import Sequence
from pathlib import Path

from cs_intelligence.dataset.config import load_config
from cs_intelligence.dataset.git import open_git
from cs_intelligence.dataset.labels import label_rows, write_labels


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="dataset")
    commands = parser.add_subparsers(dest="command", required=True)
    label = commands.add_parser("label", help="label the commits of the configured repositories")
    label.add_argument("--config", type=Path, required=True)
    label.add_argument(
        "--clones", type=Path, required=True, help="folder holding a full clone at <owner>/<name>"
    )
    label.add_argument("--out", type=Path, required=True, help="folder for labels.jsonl")
    args = parser.parse_args(argv)

    config = load_config(args.config)
    rows = []
    for repository in config.repositories:
        with open_git(args.clones / repository.name) as git:
            rows += label_rows(git, repository, config.fix_words)
    write_labels(args.out / "labels.jsonl", rows)
    return 0


if __name__ == "__main__":
    sys.exit(main())

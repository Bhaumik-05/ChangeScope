"""A JSON Lines file that each answer is appended to as soon as it arrives."""

import json
from pathlib import Path
from typing import Any


class Cache:
    def __init__(self, path: Path) -> None:
        self.path = path
        self.records: list[dict[str, Any]] = []
        if path.exists():
            self.records = [json.loads(line) for line in path.read_bytes().splitlines()]

    def append(self, record: dict[str, Any]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self.path.open("ab") as file:
            file.write(f"{json.dumps(record, sort_keys=True, separators=(',', ':'))}\n".encode())
        self.records.append(record)

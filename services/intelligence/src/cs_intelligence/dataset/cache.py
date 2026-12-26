"""A JSON Lines file that each answer is appended to as soon as it arrives."""

import json
from pathlib import Path
from typing import Any


class Cache:
    def __init__(self, path: Path) -> None:
        self.path = path
        self.records: list[dict[str, Any]] = []
        if not path.exists():
            return
        content = path.read_bytes()
        whole = content[: content.rfind(b"\n") + 1]
        if whole != content:
            # An interrupted append. It is cut off, so the next record starts its own line.
            path.write_bytes(whole)
        self.records = [json.loads(line) for line in whole.splitlines()]

    def append(self, record: dict[str, Any]) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self.path.open("ab") as file:
            file.write(f"{json.dumps(record, sort_keys=True, separators=(',', ':'))}\n".encode())
        self.records.append(record)

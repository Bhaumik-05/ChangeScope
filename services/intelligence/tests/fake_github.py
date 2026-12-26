"""Answers the builder's GraphQL queries from memory, in the shape GitHub answers them.

Every name in it is invented. No test uses the network.
"""

import re
from typing import Any

from cs_intelligence.dataset.github import GitHubError

REPOSITORY_ID = "R_1"


def issue(number: int, created: str, *labels: str) -> dict[str, Any]:
    return {
        "number": number,
        "createdAt": created,
        "labels": {"nodes": [{"name": label} for label in labels]},
    }


def pull(
    number: int,
    merge: str | None,
    head: str,
    closes: list[int],
    commits: int = 1,
    state: str = "MERGED",
    closes_in: str = REPOSITORY_ID,
) -> dict[str, Any]:
    nodes = [{"number": n, "repository": {"id": closes_in}} for n in closes]
    return {
        "number": number,
        "state": state,
        "mergeCommit": None if merge is None else {"oid": merge},
        "headRefOid": head,
        "commits": {"totalCount": commits},
        "closingIssuesReferences": {"nodes": nodes},
    }


class FakeGitHub:
    def __init__(
        self,
        issues: list[dict[str, Any]] | None = None,
        pulls: list[dict[str, Any]] | None = None,
        pulls_of_commit: dict[str, list[int]] | None = None,
        name: str = "acme/shop",
        page: int = 100,
        fails: dict[str, int] | None = None,
    ) -> None:
        """`fails` maps a query to the number of answers it gives before the rate limit."""
        self.fails = fails or {}
        self.asked: list[str] = []
        self.issues = issues or []
        self.pulls = pulls or []
        self.pulls_of_commit = pulls_of_commit or {}
        self.name = name
        self.page = page
        self.tokens: list[str] = []

    def __call__(self, query: str, variables: dict[str, Any], token: str) -> dict[str, Any]:
        self.tokens.append(token)
        operation = query.split("(", 1)[0].split()[-1]
        if self.asked.count(operation) >= self.fails.get(operation, len(self.asked) + 1):
            raise GitHubError("GitHub rate limit")
        self.asked.append(operation)
        if operation == "Repository":
            return {"repository": {"id": REPOSITORY_ID, "nameWithOwner": self.name}}
        if operation == "Issues":
            return {"repository": {"issues": self._page(self.issues, variables)}}
        if operation == "Pulls":
            found = self.pulls
            if "states: MERGED" in query:
                found = [p for p in found if p["state"] == "MERGED"]
            return {"repository": {"pullRequests": self._page(found, variables)}}
        assert operation == "Parents", operation
        answer = {}
        for alias, sha in re.findall(r'(\w+): object\(oid: "([0-9a-f]{40})"\)', query):
            numbers = self.pulls_of_commit.get(sha, [])
            nodes = [{"number": n, "repository": {"id": REPOSITORY_ID}} for n in numbers]
            answer[alias] = {"associatedPullRequests": {"nodes": nodes}}
        return {"repository": answer}

    def _page(self, items: list[dict[str, Any]], variables: dict[str, Any]) -> dict[str, Any]:
        start = int(variables["after"] or 0)
        end = start + self.page
        info = {"hasNextPage": end < len(items), "endCursor": str(end)}
        return {"pageInfo": info, "nodes": items[start:end]}

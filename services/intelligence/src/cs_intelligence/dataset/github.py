"""Issues and merged pull requests from GitHub, listed 100 at a time and cached.

Only derived fields are asked for and stored: numbers, label names, creation times, SHAs and
closing links. No title, body or author is ever requested. The token goes into the request header
and nowhere else.
"""

import http.client
import json
import urllib.request
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from cs_intelligence.dataset.cache import Cache
from cs_intelligence.dataset.history import Commit
from cs_intelligence.dataset.repositories import RepositoryError

_URL = "https://api.github.com/graphql"
_PAGE = 100

_REPOSITORY = """query Repository($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) { id nameWithOwner }
}"""
_ISSUES = """query Issues($owner: String!, $name: String!, $after: String) {
  repository(owner: $owner, name: $name) {
    issues(first: 100, after: $after, orderBy: {field: CREATED_AT, direction: ASC}) {
      pageInfo { hasNextPage endCursor }
      nodes { number createdAt labels(first: 100) { nodes { name } } }
    }
  }
}"""
_PULLS = """query Pulls($owner: String!, $name: String!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(states: MERGED, first: 100, after: $after,
                 orderBy: {field: CREATED_AT, direction: ASC}) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number headRefOid mergeCommit { oid } commits { totalCount }
        closingIssuesReferences(first: 100) { nodes { number repository { id } } }
      }
    }
  }
}"""
_PARENT = """object(oid: "{sha}") {{
  ... on Commit {{ associatedPullRequests(first: 100) {{ nodes {{ number repository {{ id }} }} }} }}
}}"""


class GitHubError(RepositoryError):
    """An answer is missing. Nothing of the request or the response is kept in the error."""

    def __init__(self) -> None:
        super().__init__("ISSUE_UNKNOWN")


def post(query: str, variables: dict[str, Any], token: str) -> dict[str, Any]:
    body = json.dumps({"query": query, "variables": variables}).encode()
    headers = {"Authorization": f"bearer {token}", "User-Agent": "changescope-dataset"}
    request = urllib.request.Request(_URL, data=body, headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            answer = json.load(response)
    except OSError, ValueError, http.client.HTTPException:
        raise GitHubError from None
    if answer.get("errors") or not isinstance(answer.get("data"), dict):
        raise GitHubError
    data: dict[str, Any] = answer["data"]
    return data


@dataclass(frozen=True)
class Issue:
    created: float
    """Seconds since 1970."""
    labels: tuple[str, ...]


class GitHub:
    """One repository's answers: from the cache, and from GitHub for what it lacks."""

    def __init__(self, repository: str, token: str | None, cache: Cache) -> None:
        self._owner, self._name = repository.split("/")
        self._token = token
        self._cache = cache
        found = [r for r in cache.records if r["type"] == "repository"]
        if not found:
            answer = self._ask(_REPOSITORY, {})
            record = {"type": "repository", "id": answer["id"], "name": answer["nameWithOwner"]}
            cache.append(record)
            found = [record]
        self._id: str = found[0]["id"]
        self.names = {repository.casefold(), found[0]["name"].casefold()}
        """The names a commit message may use for this repository."""

    def issues(self) -> dict[int, Issue]:
        return {
            item["number"]: Issue(
                datetime.fromisoformat(item["created"]).timestamp(), tuple(item["labels"])
            )
            for item in self._pages("issues", _ISSUES, "issues", self._issue)
        }

    def closing_links(self, commits: list[Commit]) -> dict[str, set[int]]:
        """For each commit that a merged pull request landed as, the issues the request closes."""
        pulls = [p for p in self._pages("pulls", _PULLS, "pullRequests", self._pull) if p["closes"]]
        history = {commit.sha: commit for commit in commits}

        def single_parent(sha: str | None) -> str | None:
            commit = history.get(sha) if sha else None
            return commit.parents[0] if commit and len(commit.parents) == 1 else None

        # A request of several commits landed as one only if it was squashed, not rebased.
        parents = {p["number"]: single_parent(p["merge"]) for p in pulls if p["commits"] > 1}
        of_parent = self._pulls_of({sha for sha in parents.values() if sha})

        links: dict[str, set[int]] = {}
        for pull in pulls:
            number, merge = pull["number"], pull["merge"]
            landed = None
            if pull["commits"] == 1:
                if single_parent(merge):
                    landed = merge
                # Landed with a merge commit: the request's own commit is in the history.
                elif merge in history and single_parent(pull["head"]):
                    landed = pull["head"]
            else:
                parent = parents[number]
                if parent and number not in of_parent[parent]:
                    landed = merge
            if landed:
                links.setdefault(landed, set()).update(pull["closes"])
        return links

    def _pulls_of(self, shas: set[str]) -> dict[str, set[int]]:
        """The pull requests each commit belongs to."""
        known: dict[str, list[int]] = {}
        for record in self._cache.records:
            if record["type"] == "parents":
                known.update(record["items"])
        missing = sorted(shas - set(known))
        for start in range(0, len(missing), _PAGE):
            batch = missing[start : start + _PAGE]
            # The SHAs come from Git's own output, so they are safe to put in the query.
            fields = "\n".join(f"c{n}: {_PARENT.format(sha=sha)}" for n, sha in enumerate(batch))
            query = (
                "query Parents($owner: String!, $name: String!) {\n"
                f"  repository(owner: $owner, name: $name) {{\n{fields}\n  }}\n}}"
            )
            answer = self._ask(query, {})
            items = {}
            for n, sha in enumerate(batch):
                if answer.get(f"c{n}") is None:
                    raise GitHubError
                nodes = answer[f"c{n}"]["associatedPullRequests"]["nodes"]
                items[sha] = self._of_this_repository(nodes)
            self._cache.append({"type": "parents", "items": items})
            known.update(items)
        return {sha: set(known[sha]) for sha in shas}

    def _pages(
        self,
        kind: str,
        query: str,
        field: str,
        derive: Callable[[dict[str, Any]], dict[str, Any]],
    ) -> Iterator[dict[str, Any]]:
        """Every item of a list. A cached page is not asked for again."""
        pages = [r for r in self._cache.records if r["type"] == kind]
        while not pages or pages[-1]["next"] is not None:
            after = pages[-1]["next"] if pages else None
            answer = self._ask(query, {"after": after})[field]
            info = answer["pageInfo"]
            page = {
                "type": kind,
                "items": [derive(node) for node in answer["nodes"]],
                "next": info["endCursor"] if info["hasNextPage"] else None,
            }
            self._cache.append(page)
            pages.append(page)
        for page in pages:
            yield from page["items"]

    def _ask(self, query: str, variables: dict[str, Any]) -> dict[str, Any]:
        if not self._token:
            raise GitHubError
        variables = {"owner": self._owner, "name": self._name, **variables}
        answer: dict[str, Any] | None = post(query, variables, self._token).get("repository")
        if answer is None:
            raise GitHubError
        return answer

    def _issue(self, node: dict[str, Any]) -> dict[str, Any]:
        return {
            "number": node["number"],
            "created": node["createdAt"],
            "labels": [label["name"] for label in node["labels"]["nodes"]],
        }

    def _pull(self, node: dict[str, Any]) -> dict[str, Any]:
        merge = node["mergeCommit"]
        return {
            "number": node["number"],
            "merge": merge["oid"] if merge else None,
            "head": node["headRefOid"],
            "commits": node["commits"]["totalCount"],
            "closes": self._of_this_repository(node["closingIssuesReferences"]["nodes"]),
        }

    def _of_this_repository(self, nodes: list[dict[str, Any]]) -> list[int]:
        return [node["number"] for node in nodes if node["repository"]["id"] == self._id]

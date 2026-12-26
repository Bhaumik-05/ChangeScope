"""Issues and merged pull requests from GitHub, listed 100 at a time and cached.

Only derived fields are asked for and stored: numbers, label names, creation times, SHAs and
closing links. No title, body or author is ever requested. The token goes into the request header
and nowhere else.
"""

import http.client
import json
import urllib.error
import urllib.request
from collections.abc import Callable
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

    def __init__(self, cause: str = "GitHub request failed") -> None:
        super().__init__("ISSUE_UNKNOWN")
        self.cause = cause


def post(query: str, variables: dict[str, Any], token: str) -> dict[str, Any]:
    body = json.dumps({"query": query, "variables": variables}).encode()
    headers = {"Authorization": f"bearer {token}", "User-Agent": "changescope-dataset"}
    request = urllib.request.Request(_URL, data=body, headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            answer = json.load(response)
    except urllib.error.HTTPError as error:
        limited = error.code in (403, 429)
        raise GitHubError("GitHub rate limit") if limited else GitHubError() from None
    except OSError, ValueError, http.client.HTTPException:
        raise GitHubError from None
    errors = answer.get("errors")
    if errors:
        limited = any(entry.get("type") == "RATE_LIMITED" for entry in errors)
        raise GitHubError("GitHub rate limit") if limited else GitHubError()
    data = answer.get("data")
    if not isinstance(data, dict):
        raise GitHubError
    return data


@dataclass(frozen=True)
class Issue:
    created: float
    """Seconds since 1970."""
    labels: tuple[str, ...]


@dataclass(frozen=True)
class Links:
    closes: dict[str, set[int]]
    """For each commit that a merged pull request landed as, the issues the request closes."""
    found: set[str]
    """Commits some listed pull request is known to belong to."""
    undecided: set[str]
    """Commits whose pull request could not be told apart from a rebase."""
    complete: bool


class GitHub:
    """One repository's answers: from the cache, and from GitHub for what it lacks."""

    def __init__(self, repository: str, token: str | None, cache: Cache) -> None:
        self._owner, self._name = repository.split("/")
        self._token = token
        self._cache = cache
        self.failure: str | None = None
        """Why the first failed lookup failed. No further request is made after it."""
        self.issues_complete = False
        found = [r for r in cache.records if r["type"] == "repository"]
        if not found:
            try:
                answer = self._ask(_REPOSITORY, {})
            except GitHubError:
                pass
            else:
                record = {"type": "repository", "id": answer["id"], "name": answer["nameWithOwner"]}
                cache.append(record)
                found = [record]
        self._id: str | None = found[0]["id"] if found else None
        self.names = {repository.casefold(), *(r["name"].casefold() for r in found)}
        """The names a commit message may use for this repository."""

    def issues(self) -> dict[int, Issue]:
        """Every issue, or those listed before a failure, when `issues_complete` stays false."""
        items, self.issues_complete = self._pages("issues", _ISSUES, "issues", self._issue)
        return {
            item["number"]: Issue(
                datetime.fromisoformat(item["created"]).timestamp(), tuple(item["labels"])
            )
            for item in items
        }

    def closing_links(self, commits: list[Commit]) -> Links:
        listed, complete = self._pages("pulls", _PULLS, "pullRequests", self._pull)
        found = {sha for p in listed for sha in (p["merge"], p["head"]) if sha}
        pulls = [p for p in listed if p["closes"]]
        history = {commit.sha: commit for commit in commits}

        def single_parent(sha: str | None) -> str | None:
            commit = history.get(sha) if sha else None
            return commit.parents[0] if commit and len(commit.parents) == 1 else None

        # A request of several commits landed as one only if it was squashed, not rebased.
        parents = {p["number"]: single_parent(p["merge"]) for p in pulls if p["commits"] > 1}
        of_parent = self._pulls_of({sha for sha in parents.values() if sha})

        closes: dict[str, set[int]] = {}
        undecided: set[str] = set()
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
                if parent and parent not in of_parent:
                    undecided.add(merge)
                elif parent and number not in of_parent[parent]:
                    landed = merge
            if landed:
                closes.setdefault(landed, set()).update(pull["closes"])
        return Links(closes, found, undecided, complete)

    def _pulls_of(self, shas: set[str]) -> dict[str, set[int]]:
        """The pull requests each commit belongs to, for the commits that could be looked up."""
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
            try:
                answer = self._ask(query, {})
                if any(answer.get(f"c{n}") is None for n in range(len(batch))):
                    raise GitHubError
            except GitHubError:
                break
            items = {
                sha: self._of_this_repository(answer[f"c{n}"]["associatedPullRequests"]["nodes"])
                for n, sha in enumerate(batch)
            }
            self._cache.append({"type": "parents", "items": items})
            known.update(items)
        return {sha: set(known[sha]) for sha in shas if sha in known}

    def _pages(
        self,
        kind: str,
        query: str,
        field: str,
        derive: Callable[[dict[str, Any]], dict[str, Any]],
    ) -> tuple[list[dict[str, Any]], bool]:
        """The items of a list, and whether it is complete. A cached page is not asked again."""
        pages = [r for r in self._cache.records if r["type"] == kind]
        while not pages or pages[-1]["next"] is not None:
            after = pages[-1]["next"] if pages else None
            try:
                answer = self._ask(query, {"after": after})[field]
            except GitHubError:
                break
            info = answer["pageInfo"]
            page = {
                "type": kind,
                "items": [derive(node) for node in answer["nodes"]],
                "next": info["endCursor"] if info["hasNextPage"] else None,
            }
            self._cache.append(page)
            pages.append(page)
        complete = bool(pages) and pages[-1]["next"] is None
        return [item for page in pages for item in page["items"]], complete

    def _ask(self, query: str, variables: dict[str, Any]) -> dict[str, Any]:
        if self.failure is None and not self._token:
            self.failure = "no GitHub token"
        if self.failure is not None:
            raise GitHubError(self.failure)
        assert self._token
        variables = {"owner": self._owner, "name": self._name, **variables}
        try:
            answer: dict[str, Any] | None = post(query, variables, self._token).get("repository")
            if answer is None:
                raise GitHubError
        except GitHubError as error:
            self.failure = error.cause
            raise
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

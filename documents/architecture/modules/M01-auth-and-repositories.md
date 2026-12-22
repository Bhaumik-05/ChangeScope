# M01 Authentication and repositories

Requirements FR-01–04 · [SRS 3.0](../../SRS01.md) · [Architecture](../README.md)

- **Parts:** `AuthService` (Better Auth), `GitHubClient`, `AccessGuard`, `RepositoryService`
- **Sign-in:** one GitHub App handles user sign-in and repository access. Sessions are stored in Redis.
- **Access rule:** a user may use a repository only if they connected it and GitHub still grants access. Jobs, indexes and reports inherit the rule from their repository.
- **Disconnect:** cancel queued jobs, then delete graphs, clone and rows (D9). Nothing changes on GitHub.
- **Failure:** if GitHub cannot be reached, a cached access result is used until it expires. After that, access is refused.

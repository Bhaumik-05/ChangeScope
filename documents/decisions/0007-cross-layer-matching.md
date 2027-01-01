# 0007 — How requests, models and tests are matched across layers

**Status:** Proposed on 1 January 2027 with the F11 spec. Accepted when that spec is approved.

Points 1 to 4 need new SRS wording, given below. The SRS is edited after acceptance, in the first pull request of F11.

## Decision

1. **URLs are followed through project functions.** A function that only returns a static URL is read like a constant. When a function passes one of its parameters on as the URL, the request belongs to the function that supplies the path, not to the wrapper.
2. **An address from the environment or on localhost can match.** The link is inferred, and is made only when exactly one endpoint of the repository has the method and the full path, with at least one literal segment.
3. **A model looked up by its literal registered name can match.** `mongoose.model('Invoice')` is an inferred link when exactly one model has that name in the same package or, when the package has none, in the repository.
4. **supertest in test files is a third HTTP client**, next to fetch and Axios. F09 asked for it: FR-24 needs route references from tests.
5. **An endpoint is linked to all project middleware that runs before it:** in its route call, on its router and on the application, in order of registration.
6. **An endpoint counts as changed** when its route call changes, or the middleware in the calls that build its router. Middleware of the whole application does not count.

### Wording for SRS §3.3

The row `REQUESTS` becomes:

> | `REQUESTS` | Client function or test code → Express endpoint. Match a statically identified service, HTTP method and path template. Mark the match as inferred. |

In the row `READS`, `WRITES`, `USES_SCHEMA`, this is added at the end:

> A model looked up by its literal registered name is inferred, when exactly one model has that name in the package or, when it has none there, in the repository.

The last two sentences of the paragraph on HTTP matching become:

> When several routes match, the one with the most literal segments is chosen, and a static localhost port limits the match to the application that listens on it. An address that is read from an environment variable, or is on localhost, can match when exactly one endpoint then remains for the method and the full path, with at least one literal segment. Any other unknown host, an arbitrary computed path or multiple plausible routes leaves the reference unresolved. A URL is followed through project functions that return it or pass it on, and the request then belongs to the function that supplies the path. A shared name alone cannot establish an edge.

### Wording for SRS AC-11

> HTTP matching covers fetch and Axios, and supertest in test files. RTK Query, GraphQL clients and generated API clients are reported as limitations.

## Why

Counted on 1 January 2027 in the clones of F13, without test files:

- LibreChat keeps its paths in functions such as `endpoints.user()` and sends them through `_get(url)`. 86 of its 112 fetch and Axios calls take a variable or an expression. Without point 1 nearly every such request is unresolved.
- idurar takes its server address from `import.meta.env.VITE_BACKEND_SERVER` or `http://localhost:8888`. Under the old wording of §3.3 no request of it could be linked.
- idurar looks models up by name 61 times and defines 19. Mongoose itself uses this string as the key, so it is more than a shared name, but no import proves it. That is why the link is inferred.
- A wrapper as the source of a request would link every caller of `_get` to every endpoint.

## Rejected

- Keeping an environment address unresolved: no false link, but impact would stop at the server in projects such as idurar.
- Reading `.env` files: F02 does not hand them over, and they can hold secrets.
- Marking a model looked up by name as resolved: it hides that no import proves it.
- Linking only the middleware of the route call: it misses `router.use(auth)`, the usual way to protect a router.
- Counting application middleware as a change of every endpoint: adding `helmet()` would report each endpoint of the project as changed.

## Consequences

- An environment address can point to another service that has the same path. The link is then false. It is inferred, and the limitation is in the F11 spec.
- A change in middleware of the whole application affects every endpoint after it, and its clients. Scores of such changes are high.
- `CLAUDE.md` names what may be inferred. The model looked up by name is added there.
- Indexes differ from earlier ones, so `ENGINE_VERSION` is raised.

# Learning ChangeScope

Short notes on what we have built so far and the ideas behind it. Status as of 2 January 2027.

**ChangeScope in one sentence:** give it two versions of a MERN project, and it tells you what changed, what that change may affect, which tests to run first and how risky the change looks.

## Read in this order

| # | Note | Main idea | Feature |
| --- | --- | --- | --- |
| 1 | [Big picture](01-big-picture.md) | The whole pipeline | All |
| 2 | [Reading Git](02-reading-git.md) | Snapshots, merge base | F02 |
| 3 | [Parsing and entities](03-parsing-and-entities.md) | Syntax trees, entities, keys, hashes | F03 |
| 4 | [Linking code](04-linking-code.md) | Who uses whom, with proof | F04 |
| 5 | [The graph](05-dependency-graph.md) | Nodes, edges, neighbours | F05 |
| 6 | [Change detection](06-change-detection.md) | Comparing two versions | F06 |
| 7 | [Impact analysis](07-impact-analysis.md) | Following links backwards | F07 |
| 8 | [Scores](08-scores.md) | Structural impact and heuristic risk | F08 |
| 9 | [Test recommendation](09-test-recommendation.md) | Which tests to run first | F09 |
| 10 | [Express and MongoDB](10-express-and-mongodb.md) | Linking routes, handlers and models | F11 |
| 11 | [Dataset and SZZ](11-dataset-and-szz.md) | Finding commits that caused bugs | F13 |
| 12 | [Engineering rules](12-engineering-rules.md) | Contracts, fixtures, determinism, safety | F01 |

## What is done

| Feature | Status |
| --- | --- |
| F01 Foundation | Verified |
| F02 to F09 | Shipped |
| F11 Express, HTTP, MongoDB | Building, 16 of 29 tasks. MongoDB is in `main`. Express is in progress on the feature branch. HTTP clients are not started. |
| F13 Dataset | Building, 9 of 16 tasks. The labelling code is done. The real dataset is not. |
| F10, F12, F14 to F21 | Not started: CSS links, the 25 features, ML model, Gemini, API, sign-in, screens, CLI |

## The example used everywhere

All notes use the sample project `fixtures/mern-orders`, a small shop:

```mermaid
flowchart LR
    A["Checkout<br/>React component"] --> B["placeOrder<br/>client function"]
    B -.->|"HTTP"| C["POST /api/orders<br/>endpoint"]
    C --> D["createOrder<br/>handler"]
    D --> E["Order<br/>model"]
    E --> F["OrderSchema<br/>schema"]
```

An arrow means "uses". The dotted HTTP link is **not built yet** (F11, part 3), so today the client and server halves are not joined.

## Try it

Run from the repository root, on any Git project:

```powershell
pnpm --silent runner index <path> --ref HEAD
pnpm --silent runner analyze <path> --base HEAD~1 --head HEAD
```

# 12. Engineering rules (F01 and the whole project)

**Summary:** Five habits keep the results trustworthy and let three people work at the same time.

## 1. Contracts: agree on the shape first

`packages/contracts` defines what an entity, a link and a report look like. Zod checks the data while the program runs.

**Analogy:** a standard plug and socket. The lamp maker and the house builder never meet, yet the lamp fits.

## 2. Imports point one way

```mermaid
flowchart TD
    A["apps<br/>runner today; CLI, API, web later"] --> E["engine"]
    A --> C["contracts"]
    E --> C
```

The engine knows nothing about the web, a database or a network. So it works offline and is easy to test.

## 3. Fixtures: know the answer before you ask

`fixtures/mern-orders` is a small project with a **hand-written** `expected.json`.

**Analogy:** a teacher solves the exam before marking it. Copying the answer from a student's paper would prove nothing, so we never paste engine output into the expected result.

## 4. Determinism: same input, same output

The same commits and engine version give **byte-identical** JSON. Lists are sorted, and times stay outside the compared part.

**Analogy:** a calculator. If 2 + 2 were sometimes 5, you could not use it to check anything.

## 5. Never run the code you analyze

No scripts, no `npm install`, no config execution, no database connection.

**Analogy:** inspect an unknown parcel with an X-ray. Do not open it.

## How a feature is built

```mermaid
flowchart LR
    S["Spec<br/>what"] --> A1["Approve"] --> P["Plan<br/>how"] --> A2["Approve"] --> B["Build<br/>test first"] --> V["Verify"] --> H["Ship"]
```

A hook blocks edits to product code until the spec and plan are approved.

**Test first** means: write a failing test, write the code, see it pass. The failing step proves that the test can catch the mistake.

## Honest results

| Situation | Wrong | Right |
| --- | --- | --- |
| A link cannot be proven | Guess | List it as unresolved, with a reason |
| A file cannot be parsed | Ignore it | Report a limitation |
| No ML result | Show 0 | Show a status and a reason |

**Where to read more:** `documents/SRS01.md` (what it must do), `documents/architecture/` (how it is built), `documents/decisions/` (why)

**Check yourself:** Why is `expected.json` written by hand? <details><summary>Answer</summary>If it came from the engine, a wrong engine would agree with its own mistake, and the test would still pass.</details>

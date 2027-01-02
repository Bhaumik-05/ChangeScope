# 4. Linking code (F04)

**Summary:** F04 finds who uses whom in JavaScript and TypeScript. It follows imports and bindings to the real declaration, and it never links two things only because their names match.

## Real-life analogy

Your phone shows a call from "Rahul". You know three people with that name. Guessing could be embarrassing, so you check the **phone number**. Names are hints; the number is proof. In code, the "number" is the chain of imports.

## Diagram

```mermaid
flowchart LR
    U["Checkout.tsx<br/>placeOrder(items)"] --> I["import placeOrder<br/>from './api.ts'"]
    I --> D["api.ts<br/>function placeOrder"]
    X["other.ts<br/>function placeOrder"]
    U -.-|"no link: same name only"| X
```

## The links F04 makes

| Link | Example |
| --- | --- |
| `IMPORTS` | `Checkout.tsx` imports `api.ts` |
| `CALLS` | `Checkout` calls `formatTotal` |
| `REFERENCES` | `placeOrder` mentions the type `OrderItem` |
| `RENDERS` | One component shows another in JSX |
| `USES_HOOK` | A component uses `useCart` |

Every link stores **evidence**: the exact lines that prove it.

## Four possible answers

```mermaid
flowchart TD
    Q["A use of a name"] --> A{"What do the imports prove?"}
    A -->|"One target"| R["Resolved link"]
    A -->|"A strong match, not full proof"| N["Inferred link"]
    A -->|"Several targets, or unclear"| U["Unresolved reference<br/>with a reason"]
    A -->|"A library"| E["External call, counted"]
```

Inferred links come from later stages, such as HTTP matching (note 10).

## The golden rule

> **A false link is worse than a missing one.**

A missing link is reported, so you know to look yourself. A false link sends you to the wrong place and makes you stop trusting the tool.

## Two parsers, two jobs

| Tool | Job | Like |
| --- | --- | --- |
| Tree-sitter | Structure of one file; survives broken code | Reading one page |
| TypeScript compiler | What a name means across files | Following "see page 40" |

**Where in the code:** `packages/engine/src/resolve/`

**Check yourself:** A file defines `save` twice and something calls `save()`. What happens? <details><summary>Answer</summary>The call is unresolved with the reason `ambiguous`, and both definitions are listed as candidates.</details>

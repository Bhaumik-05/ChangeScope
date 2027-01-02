# 3. Parsing and entities (F03)

**Summary:** A parser turns text into a tree. From that tree we pick the named things, called **entities**, and give each one a stable key and a fingerprint.

## Real-life analogy

To a computer, a file is one long string, like a sentence with no grammar. A parser works like a grammar teacher who marks the subject, verb and object. F03 then writes an **ID card** for every important word.

## Diagram

```mermaid
flowchart TD
    T["Text of orders.ts"] --> P["Tree-sitter parser"]
    P --> A["Syntax tree"]
    A --> F["file: orders.ts"]
    A --> C["function: createOrder"]
    C --> K["key"]
    C --> R["range: lines 4 to 7"]
    C --> X["complexity: 1"]
    C --> H["content hash"]
```

## Key and ID

```text
key = server|server/src/controllers/orders.ts|function|createOrder
      package | path                          | kind   | name

id  = <commit SHA>:<key>
```

- The **key** is like a person's name and address: the same in both versions, so we can match them.
- The **ID** adds the commit, like a photo with a date: it points to one version only.

## The content hash ignores formatting

A hash is a fingerprint of the code's **tokens**, its meaningful pieces. Comments and spaces do not count.

| Edit | Hash changes? |
| --- | --- |
| Add a comment or reformat | No |
| `toFixed(2)` becomes `toFixed(1)` | Yes |

So running a formatter on the whole project reports no changed entities.

## Cyclomatic complexity

The number of independent paths through a function. It starts at 1, and each decision, such as an `if`, adds 1. Think of a road: each fork adds one more route that needs testing.

```js
function price(user) {
  if (user.isMember) return 80; // one fork
  return 100;
}                               // complexity = 2
```

## Broken files

A syntax error does not stop the analysis. The broken declaration is left out, a `PARSE_ERROR` is reported, and everything else continues.

**Where in the code:** `packages/engine/src/parse/`

**Check yourself:** You rename `createOrder` to `addOrder`. What does the key do? <details><summary>Answer</summary>It changes, because the name is part of it. ChangeScope reports one deleted and one added function. It does not guess that it was a rename.</details>

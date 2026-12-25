# F03 — follow-ups

Findings of verification that do not block F03: only unusual code hits them (the owner's rule of 2026-12-26: only a wrong result on ordinary MERN code blocks). They are not in the spec's known limitations, so AC9 and AC13 still cover them. Each was reproduced on 2026-12-26.

## Findings

| Input | What happens | Expected |
| --- | --- | --- |
| `const p = import('./x')`, `const { a } = import('m')` | Records `*>p` and `a>a`, as if `p` held the module | No bound name: without `await` it is a promise |
| `const { Component: C } = require('react'); class X extends C {}` | `X` is a `class` | `component` |
| `function f(a? /* c */ : number) {}` in TypeScript | `PARSE_ERROR`, and no `f` | The comment changes nothing |
| `export * from './a'` | The bound name has `local: '*'` | No `local` |
| `a[type="text" i] { }` | `PARSE_ERROR`, and the rule is lost | A style rule: the flag is valid CSS |
| `<button type=button>Save</button>` against the same with `Save` on its own line | The document hash differs | The same hash: a browser shows both alike |
| `let Sentry; Sentry = require('@sentry/node')` | No bound name | `*>Sentry` |
| `<p>a    {n}</p>` against `<p>a {n}</p>` | The component hash differs | The same hash: the page renders both alike |
| `style="color:red;margin:0"` against `style="color: red; margin: 0"` in HTML | The document hash differs | The same hash |
| A `gql` template that is re-indented | The variable's hash differs | No change needed unless GraphQL is compared as GraphQL: the string itself differs |

## To settle before F10

`app.use('/api/users', require('./routes/users'))` records the specifier and no bound name. This follows the spec: a name with no `local` is recorded only for a member that is read. F10 mounts routers this way, so decide in its spec whether the record should say that the whole module is used (`imported: '*'` with no `local`), or whether F10 reads that from the record's range.

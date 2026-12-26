# F03 — follow-ups

Findings of verification that do not block F03: only unusual code hits them (the owner's rule of 2026-12-26: only a wrong result on ordinary MERN code blocks). Each was reproduced on 2026-12-26, and the spec now lists them under "Known limitations" (amended that day), except the question for F10.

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
| `font: 12px/1.50 Arial` against `12px/1.5` | The selector hash differs: a number right after `/` is not rewritten | The same hash |
| A `gql` template that is re-indented | The variable's hash differs | No change needed unless GraphQL is compared as GraphQL: the string itself differs |

## To settle before F10

`app.use('/api/users', require('./routes/users'))` records the specifier and no bound name. This follows the spec: a name with no `local` is recorded only for a member that is read. F10 mounts routers this way, so decide in its spec whether the record should say that the whole module is used (`imported: '*'` with no `local`), or whether F10 reads that from the record's range.

## Valid CSS that is still rejected

Found on 2026-12-26 by running a list of some 280 CSS forms through the parser. None is likely in a MERN project. Each gives a `PARSE_ERROR`, and most lose their rule.

- `[type="x" s]` (with `i` above).
- `var(--a,)` with an empty fallback; `! important` with a space; `if(style(…))`.
- `@page :first`; `@custom-media`; an `@container` with a range condition such as `(inline-size > 400px)`.
- `@container` nested in a rule.
- An at-rule not handled above whose prelude is a string, such as `@unknown "x";`.
- Old hacks: `*zoom`, `_height`, `!ie`, `progid:`, `<!-- -->`.
- `--x: { … }` as a value, and a comment left open at the end of the file.
- A stray `;` after a rule (the rule is kept).
- CSS Modules `@value primary: #BF4040;`.
- `@import "a" layer(x) prefix(y)`, with both.

## Other findings of the last review (2026-12-26)

- Preparing a stylesheet for the parser takes the square of the time on contrived input: a few hundred kilobytes of `layer(a)` with no `;`, or of `\"` in a string left open, runs for seconds, and 900 KB for more than half a minute.
- A `url()` inside a CSS string that is continued with a backslash at the end of a line is hidden like a real address. Such a file already gives a `PARSE_ERROR`.
- `layer(x)`, `source(x)` or `prefix(x)` in a declaration value, which are not CSS functions, hash differently with and without the `;` after them.

## For F06

Swapping two CSS rules changes no hash, the file's included, as the spec states for moved declarations. It can change what a page shows, since the later rule wins. F06 has the diff ranges, so decide there whether a moved rule marks the file as changed.

## From the limited check of 2026-12-26

These are not in the spec's known limitations.

- `.dark& { }`, with no space before `&`, gives a selector `.darka` that the file does not have, loses `.dark`, and gives no limitation. `.b&:hover` and `.b&.c` do the same. It came with the fix for `.dark &:hover`; hiding `&` only after a space or a combinator would bring the `PARSE_ERROR` back instead. Unlikely to be written, but a false entity: fix it first.
- `& &`, `.a & &`, `&&`, `[x]&` and `:not(.c)&` give `PARSE_ERROR`.
- `*& .c` now loses `.c` as well as giving the error.
- `@tailwind utilities` without its `;` gives `PARSE_ERROR`.

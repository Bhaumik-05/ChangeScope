# F04 — Follow-ups

Found by verification on 2026-12-26 and left as they are, by the developer's decision. Each was
reproduced.

## A crash

- **A chain of about 1,500 files that each import the next overflows the stack** inside the
  TypeScript compiler, which reads imports by recursion, and fails the whole revision. Found on
  2026-12-28 with a generated project; no single file is at fault, so none can be left out.

## A missing link

- **An unrelated script removes a production link.** `deps.mailer = { send() {} }` in a script that
  the application never loads makes `deps.mailer.send()` of the application `ambiguous`, with
  `Smtp.send` as its only candidate and no link. Property writes are read from every file that is not
  a test (`resolve/follow.ts`, `assignments`).
- **A property such as `cart: slice.reducer` is not followed in two forms:** deeper in the exported
  object, `export default { a: { cart: slice.reducer } }`, and taken apart after a default import,
  `const { cart } = r`. The object is reported as `no-entity`.

## A wrong reason

- **`Object.assign(module.exports, x)` is read only when `x` is an object literal.** With
  `require('./a')`, a variable or a spread, taking a name that it adds is `unknown-export`.

## Large output

- **A common method name lists every method of that name at each call.** In a generated project of
  1,001 files, 200 classes have a `save` method, so each of the 200 `m.save()` calls lists 200
  candidates and the index is 7.5 MB. It took 3.9 s, so time is not the problem. Found on 2026-12-28.

- **A method with a common name adds unresolved entries.** Since 2026-12-28 F03 makes `method`
  entities for the functions of `exports.api = { get() {} }`, of nested objects and of Mongoose
  schemas. One named `get` makes each `get` call on a value of unknown type `unknown-receiver` instead
  of external, such as `app.get('/')`, `req.get('h')` and `http.get()` after
  `const http = axios.create()`. `const api = { get() {} }` already did this. No link is wrong. In a
  generated project of 1,000 files that each export `api.get` and call `get` on an unknown value, the
  index grew from 5.4 MB to 92 MB, because each call lists 1,000 candidates. It took no longer.

## A silent call

- **A function that a `var` declares twice gives its callers neither a link nor an unresolved
  reference.** With `var v = function () { return 1; };` and `var v = function () { return 2; };`,
  F03 gives `v` and `v#2`, but a call `v()` in that file is not reported. Two `function v() {}` are
  `ambiguous` since 2026-12-31. Found on 2026-12-31. From another file, and in other forms of a double
  definition, the caller has a false link to the first one: see the
  [F08 follow-ups](../F08-scores-report/follow-ups.md).
- **`const s = require('./m'); s(1)`, where `m` only sets `exports.a`, is not reported.** The same call
  written as `require('./m')(1)` is `no-entity`. Such a call fails when it runs.

## A choice to revisit

- **`import … from '..'`** with both `src.js` and `src/index.js` resolves to `src.js`. That is the
  order of the spec's "Relative" step; Node.js takes `..` for the folder.

## Outside F04

- **F03 gives no entity, and no limitation, for a function with a parameter typed
  `import('./c').T[]`** (tree-sitter parse). Its links then have the file as their source.

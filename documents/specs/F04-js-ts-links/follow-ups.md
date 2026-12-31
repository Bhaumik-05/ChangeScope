# F04 — Follow-ups

Found by verification on 2026-12-26 and left as they are, by the developer's decision. Each was
reproduced.

## A false link

Found on 2026-12-31 with the repair of names that are defined twice (AC18). All are rare, and the
first two are known limitations in the spec.

- **An assignment to a function is not read.** With `function x() {}` and then `x = function () {};`, a
  call `x()` is linked to the first function.
- **A `var` that takes two modules is linked to the first.** With `var x = require('./a')` and
  `var x = require('./b')`, or one in a `try` and one in its `catch`, a call `x()` is linked to what
  `./a` exports. Suggested fix: `named` in `resolve/follow.ts` reads only the first declaration.
- **A write to a property of an object literal is linked to its getter.** With
  `const o = { get x() {…}, set x(v) {…} }`, `o.x = 1` is a use of the getter, not of the setter.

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

- **`const s = require('./m'); s(1)`, where `m` only sets `exports.a`, is not reported.** The same call
  written as `require('./m')(1)` is `no-entity`. Such a call fails when it runs.

## A choice to revisit

- **`import … from '..'`** with both `src.js` and `src/index.js` resolves to `src.js`. That is the
  order of the spec's "Relative" step; Node.js takes `..` for the folder.

## Outside F04

- **F03 gives no entity, and no limitation, for a function with a parameter typed
  `import('./c').T[]`** (tree-sitter parse). Its links then have the file as their source.

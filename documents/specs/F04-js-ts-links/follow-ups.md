# F04 — Follow-ups

Found by verification on 2026-12-26 and left as they are, by the developer's decision. Each was
reproduced.

## Wrong links

- **A later spread that overrides a property is ignored.** With `const o = { send: real }` and
  `const api = { send: fake, ...o }`, `api.send()` links to `fake`; `real` is what runs.
- **A nested export target is read as an export.** `module.exports.defaults.find = helper` makes
  `import { find }` of that module link to `helper`, though it exports no `find`
  (`resolve/exports.ts`).

## A crash

- **A long chain of aliases overflows the stack.** `export const a1 = a0;` repeated 3,000 times,
  then `a3000.go()`, throws `RangeError` and fails the whole revision. A chain of 300 works. The
  limit on how deeply a file is nested does not cover it, and hand-written code is unlikely to
  reach it.

## A wrong reason

- **`Object.assign(module.exports, { a })` is not read.** Taking `a` from that module is
  `unknown-export`, though the module exports it, and a use of it is counted as external. Since
  missing members of a module taken whole are reported, `m.a()` is `unknown-export` too.

## A choice to revisit

- **`import … from '..'`** with both `src.js` and `src/index.js` resolves to `src.js`. That is the
  order of the spec's "Relative" step; Node.js takes `..` for the folder.

## Outside F04

- **F03 gives no entity, and no limitation, for a function with a parameter typed
  `import('./c').T[]`** (tree-sitter parse). Its links then have the file as their source.

# F04 — Plan

## Approach

One synchronous function, `resolveScripts(input)`, in `packages/engine/src/resolve/`, returns a `ResolverOutput`. It reads nothing but the supplied texts and the TypeScript library files.

- **The TypeScript 6 compiler gives local scopes and types.** It runs on an in-memory host with forced module detection and the ES2023 and DOM libraries.
- **Our code resolves specifiers and follows bindings:** imports, exports, `require`, and the members of what they lead to. A class reached through `new` or `extends` is followed by us, and an inherited member is looked up in the base class that we followed.
- **A target is joined to its entity by name position.** F03's `lineIndex` turns compiler offsets into ranges, on the text without its byte order mark, so both count lines the same way.
- **A link to another file also needs an import path** from the using file, which keeps out ambient globals.

**Input type.** F04's input differs from the `Resolver` type in `pipelines/stages.ts`: it takes `commitSha`, `files`, `parsable`, `packages` (with `folder`), `configs` and `ParsedSources`. F04 does not change `stages.ts`. The adapter from `ResolverInput` belongs to the F05 revision, not to F04 (spec, "Changes F05 needs").

**Loading the resolver.** `resolveScripts` is not exported from the engine's index. The runner loads that index, so the export made it load the TypeScript compiler at every start: about 1.7 s instead of 0.8 s, and runner tests exceeded their time limit. **For the F05 revision:** the adapter must load the resolver lazily, with a dynamic `import()` when indexing runs, so runner startup stays fast.

Rejected: letting the compiler follow imports and exports too. It does not follow `require` in `.ts` files, and it silently picks one of two clashing `export *`.

No decision record: the choice stays inside `resolve/`.

## Experiments

Run on 2026-12-26 outside the repository, with TypeScript 6.0.3.

| Checked | Result |
| --- | --- |
| Files with no import or export | Linked by name, across folders. Forced module detection stops it, but not for ambient `.d.ts` globals |
| Two `export * from` with one name | The compiler picks one and says nothing |
| `require` in a `.ts` file | Not followed. In `.js` it is, but `module.exports = { f }` points at the property, not at `f` |
| A value of a union of two classes | Both methods are returned |
| Positions against F03's name records | Every record, unnamed and CommonJS forms included, starts at a compiler node |
| `tsconfig` comments, `extends`, `references` | Read from memory. A missing `extends` target is error 6053. Matching `include` needs our own code |
| 2,000 small files | About 1.1 s with the library files, 0.4 s without. They are kept, for callback types |
| Members after following `require` ourselves, by the compiler alone | Found in `.js`. In a `.ts` file that takes a class with `require`, its instance and inherited members are **not** found |
| The same with our own following of `new`, `extends` and object properties | A prototype found all 25 cases: inherited members, `this.x()` and `super.x()`, `{ f, inst: new C() }`, `exports.x`, `export default new C()`, destructured and dotted `require`, and a field holding an instance |

Not covered by the prototype: a function in a `.ts` file that returns an instance of a class taken with `require`. Such a call follows "Calls with no proven target", so it is never linked wrongly.

## Choices that fill gaps in the spec

| Topic | Choice |
| --- | --- |
| `svc.run()` where `svc: IService` | Follows "Calls with no proven target": no link to an implementation; `unknown-receiver` with candidates when a `method` entity is named `run`, else external |
| `include` and `exclude` of a referenced configuration | Matched by our own code for `*`, `**` and `?` |
| Conditions in `exports`, such as `import` and `types` | The first target, in written order, that is a file of the repository |
| `extends` with the name of a package | Followed for a package of the repository; any other is `CONFIG_NOT_READ` |
| The nearest `tsconfig.json` or `jsconfig.json` cannot be read | No aliases; a configuration higher up is not used instead |
| A file nested more than 500 levels, which would overflow the compiler and fail the whole revision | Left out like a file F03 gave no entities, with `PARSE_ERROR`; a chain of operators counts as one level, but each `\|\|`, `&&` and `??` counts. So is a file with more than 400 variables set from one another, `const b = a; const c = b;`. A file where the compiler overflows all the same is left out too, and the others are resolved again |
| `handlers['create']()`, a literal in brackets | Treated as computed: `computed-member` |
| A call of a name that a module of the project passes on from a package, such as through `export * from 'lodash'` | External, as for the package itself: through any number of modules, ES or CommonJS. A name that no module of the project declares is taken to come from the package |

## Files

| Path | Change |
| --- | --- |
| `packages/engine/package.json`, `pnpm-lock.yaml` | Add `typescript` `~6.0.3` as a dependency |
| `packages/engine/src/resolve/types.ts` | New: the input type |
| `packages/engine/src/resolve/program.ts` | New: the in-memory compiler host |
| `packages/engine/src/resolve/join.ts` | New: from a declaration to its entity |
| `packages/engine/src/resolve/config.ts` | New: `tsconfig`, `jsconfig` and `package.json` read as data |
| `packages/engine/src/resolve/modules.ts` | New: specifier to file, external or unresolved |
| `packages/engine/src/resolve/exports.ts` | New: what each module exports, and following it |
| `packages/engine/src/resolve/members.ts` | New: following `new`, `extends` and object properties |
| `packages/engine/src/resolve/uses.ts` | New: each use, its source and its edge type |
| `packages/engine/src/resolve/calls.ts` | New: calls with no proven target and the external count |
| `packages/engine/src/resolve/resolve-scripts.ts` | New: `resolveScripts` |
| `packages/engine/src/index.ts` | Unchanged: the resolver is not exported here (see "Loading the resolver") |
| `packages/engine/test/resolve/*.test.ts` | New; samples are inline strings, and `mern-orders` is read from `fixtures/` |

## Fixed after its task

| Found | Fix |
| --- | --- |
| After T7: a name in a plain export list, `export { f };`, gave no link and no unresolved entry, whether `f` was declared or imported (T4, AC5). The compiler gives the export itself for such a name, not what it refers to | `follow.ts` asks for the local target. `export { f as h }` and `export default f` were not affected |
| After T8: a call on a global that another file declares, `declare var svc: A` or `declare global`, was linked to `A.run` or reported `unknown-receiver` (T1, T6). The spec makes a name with no binding in its file external | Such a name, and what is read from it, is external: no link and no report. A global used in the file that declares it is still linked |
| Verification: a name that two `export *` give, passed on by another module, was reported and still linked | No link, through any number of modules |
| Verification: a rest or array element of a `require` linked to the export of its own name | It is what it holds; a rest has the exports not taken by name |
| Verification: a value that can be of two types was linked to one | `ambiguous`: the branches of a choice and all that an untyped variable or field is set to are read |
| Verification: `this` in an object literal or a plain function was taken for the class | Only where no function has a `this` of its own |
| Verification: `import()` without `await` was linked | It is a promise, not the module |
| Verification: a missing or ambiguous member of a module taken whole was not reported | Reported once, at the statement that takes the module |
| Verification: a spread into `module.exports`, and a name added after it is assigned, were lost | Followed |
| Verification: a function destructured from an imported object or namespace was not linked | Linked to the function |
| Verification: `import('./c').I` gave no `REFERENCES` | Referenced; `unknown-export` for a name that is not there |
| Verification: one call was reported `no-entity` and also counted or reported | Only `no-entity`. An expected count of T7 changed from 2 to 1 |
| Verification: a wrapper other than `memo` and `forwardRef` was taken for its argument, `createStore(RootReducer)` | `no-entity`, as the spec says; F03 still records the name, which F04 does not trust |
| Verification: no test of `IMPORTS` from `require`, `export … from` or `import()`, and AC15's could not see a disk read under `/repo/` | Tests added |
| Second verification: two modules that add each other's names overflowed the stack | The lookup ends |
| Second verification: a variable assigned many times, a long chain of `export … from` and variables set from one another took many seconds | What a value can be, and a passed-on name, are found once. `resolve/performance.test.ts` allows 10 s for each |
| Second verification: of two spreads that give one name, the earlier was linked | The later one |
| Second verification: a name that `module.exports =` replaces or leaves behind was still linked | Not linked |
| Second verification: a value of two types was linked to one when the variable is in another file, when a property is set again, from this or another file, or when one type has the member as a field | `ambiguous` |
| Second verification: a plain value taken apart from an imported object lost the links to the local variable | Linked to the variable |
| Second verification: writing a property of a required module, and `hasOwnProperty` on it, were `unknown-export` | Nothing, and an external call |
| Wrap-up: `module.exports.a.b = f` was read as the export `b`; `Object.assign(module.exports, { a })`, exports in a block and exports joined by commas were not read | Read as Node.js does. A name or a module that blocks can give several values is `ambiguous`, with no link |
| Wrap-up: a later spread did not override a property; `memo(forwardRef(Page))` was `no-entity`; the calls on `let x; x = require(…)` were external | Followed |
| Wrap-up: a mock set in a test file made the application's call `ambiguous` | What a test sets counts only for uses in tests |
| Wrap-up: `cart` of `export default { cart: slice.reducer }` had no link | It stands for `slice`, when the property and the object have no entity |
| Verification: `require('./m')(…)`, `new (require('./m'))()` and `extends require('./m')` had no link to what the module exports, and no report | Linked; else `no-entity` or `ambiguous`. A global that a module exports is external |
| Wrap-up: 3,000 chained variables or terms of `\|\|` failed the revision | The file is left out, with `PARSE_ERROR` |

What was left is in [follow-ups.md](follow-ups.md).

## Contract changes

None.

## Tasks

Each task fits in one session and one commit, and leaves the build passing. All test paths are under `packages/engine/test/resolve/`.

- [x] **T1** The compiler dependency, the input type, the in-memory program, relative imports, the position join, `IMPORTS` and direct calls of named imports, end to end. Test: `program.test.ts`. Covers: AC7
- [x] **T2** The source of each link, `REFERENCES`, types, `extends` and `implements`, and no edge from export statements. Test: `uses.test.ts`. Covers: AC9, AC10, AC11
- [x] **T3** `RENDERS`, `USES_HOOK` and `lazy`, then the exact `mern-orders` rows with their evidence ranges written by hand. Test: `jsx.test.ts`, `mern-orders.test.ts`. Covers: AC1, AC8
- [x] **T4** Own following of exports and members: re-exports, CommonJS, default objects and instances, `new` and `extends` through `require` in `.ts` files with inherited members and `{ f, inst: new C() }`, ambiguity and `unknown-export`. Test: `exports.test.ts`. Covers: AC5, AC6
- [x] **T5** Aliases, `extends`, `references`, repository packages, external packages and `CONFIG_NOT_READ` for a bad configuration. Test: `modules.test.ts`. Covers: AC2, AC3, AC4
- [x] **T6** Unknown receivers, computed members and the external count. Includes `svc.run()` through an interface, with and without a `method` named `run`. Test: `calls.test.ts`. Covers: AC12, AC13
- [x] **T7** Skipped targets, missing entities, syntax errors and an unreadable configuration. Test: `incomplete.test.ts`. Covers: AC14
- [x] **T8** Nothing executed or read from disk; order independence and contract schemas. Test: `safety.test.ts`. Covers: AC15, AC16

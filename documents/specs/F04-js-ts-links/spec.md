# F04 — JS/TS links with evidence

**Status:** Shipped <!-- Draft → Approved → Planned → Building → Verified → Shipped -->
Approved: spec, dhruvrajsinh9765, 2026-12-26
Approved: spec, Raj Mevawala, 2026-12-26
Approved: plan, Bhaumik-05, 2026-12-26
Approved: spec revision, dhruvrajsinh9765, 2026-12-28
Amended: AC5 and known limitations, after F03 made entities for functions of objects and schemas, dhruvrajsinh9765, 2026-12-28
Amended: `member` links, AC17, by decision [0005](../../decisions/0005-class-member-links.md), accepted by the team, 2026-12-30. Built as F07 T2.
Amended: a function declared more than once in "Joining a binding to an entity", 2026-12-31, Bhaumik-05, to be approved with the pull request
Amended: "Defined more than once" for all forms, and AC18, 2026-12-31, Bhaumik-05, to be approved with the pull request
Amended: properties assigned to an object, AC19 and known limitations, needed by F11, Raj Mevawala, 2027-01-01, to be approved with the pull request
Amended: what the MongoDB part of F11 replaces, as the approved F11 spec says, Raj Mevawala, 2027-01-02
**Requirements:** FR-11 (the JavaScript and TypeScript part), FR-13
**Depends on:** F03 (Shipped). F02 (Shipped) supplies the input in a real run; F04 is built and tested on inputs given by the test.
**Owner:** Bhaumik

## Goal

Given the files of one revision and F03's result, the engine returns the dependencies between JavaScript and TypeScript entities, each with the source ranges that prove it, the references it cannot resolve, and the number of external calls.

## In scope

- `IMPORTS`, `CALLS`, `REFERENCES`, `RENDERS` and `USES_HOOK` between entities of `.js`, `.jsx`, `.ts` and `.tsx` files (FR-11, SRS §3.3)
- Module resolution: relative paths, `tsconfig.json` and `jsconfig.json` aliases, packages of the same repository, re-exports and CommonJS
- Unresolved references, the external call count and limitations (FR-13, NFR-06)

## Out of scope

- HTML scripts and stylesheets, CSS imports, CSS modules, classes and IDs (F10)
- Endpoints, request matching, middleware and handlers, schemas, models and database access (F11)
- `TESTS` links and test discovery (F09). F04 treats a test file like any other file.
- Impact traversal and which edges it follows (F07)
- New entities. F04 adds none.
- Changes to `packages/contracts`

## Behaviour

### Input and output

F04 is a resolver of `pipelines/stages.ts`, the first in the order. It is synchronous.

| Input | Source |
| --- | --- |
| Commit SHA; every file of the tree with its `skipReason`; the path, package and text of each parsable file; the package folders | F02, through `SnapshotResult` |
| The path and text of each `package.json`, `tsconfig*.json` and `jsconfig*.json`, and of each file that one of these reaches by `extends` or `references` | F02. **`SnapshotResult` does not carry these yet** (see "Changes F05 needs"). |
| `ParsedSources`: `entities`, `limitations` and, for each file, its `grammar`, `imports`, `exports` and `names` | F03 |

The output is a `ResolverOutput`: `dependencies`, `unresolvedReferences`, `externalCallCount` and `limitations`. F04 reads the files whose grammar is `javascript`, `typescript` or `tsx`.

Nothing of the repository is executed, installed or read from disk. The TypeScript 6 compiler sees only the supplied texts and its own library files (SRS FR-11, NFR-01). Compiler calls stay in `packages/engine/src/resolve/`.

### Joining a binding to an entity

A target is found by following the binding, then matching the **position** of its declared name to F03's `NameRecord`. It is never found by name alone (SRS §3.3, FR-13). Positions are counted as F01 counts them (byte order mark and CRLF). For overloads, the target is the one entity of the implementation. For what is defined more than once, see below. A declaration with no written name, such as `module.exports = (req, res, next) => {}`, is joined by where its statement starts, which is what its `NameRecord` holds.

**Defined more than once.** A name that one place defines more than once, other than by overloads, has no one target. Each use of it, also from another file, is unresolved `ambiguous`, with all of the definitions that are entities as candidates, and is reported where it is used, not at the import. One place is:

- a block, file or function body, for each `function` and each `var` with a value. The clauses of a `switch` are one block. In JavaScript that is neither a module nor starts with `'use strict'`, a function in an inner block counts for the name outside it too.
- a class, for its methods and its fields with a value; static members and those of an instance are apart
- an object literal, for its methods and properties

A getter and its setter are not two definitions of one name. When only names or values without an entity of their own are set again, the last one counts: `{ x: a, x: b }` and `exports.x = a; exports.x = b` give `b`. An `exports.x` that is set for good always replaces an earlier one, also when both are functions.

**A property assigned to an object.** When a statement of the file itself is `X.name = value`, and `X` is a module-level binding of that file to an object literal, a use of `X.name` leads to what `value` is, also from another file and when `X` has a declared type:

- The last such statement counts, in place of a property of that name in the literal.
- When `X.name` is also set in a block after it, in a function or by a file that imports `X`, the use has no one target: a call is `ambiguous`, with those that are entities as candidates, also when there is only one.
- When `X` itself is given another value, or the value that counts is not known, there is no link to the function. The call follows "Calls with no proven target".

A link to another file needs a chain of `import`, `require` or `export` from the use to the declaration. The compiler treats files with neither as one global script, so it could otherwise link them by name. A name with no binding in its file is external.

| The binding leads to | Result |
| --- | --- |
| An entity | A dependency |
| A parameter, a local variable, or a property that is not an entity | Nothing. This row does not apply to method calls, which follow "Calls with no proven target". |
| A module-level or exported declaration that has no entity (a syntax error inside it, or a form F03 does not make) | Unresolved, `no-entity` |
| A library, the runtime or the browser | External |

### Modules and `IMPORTS`

Each `ImportRecord` of a script file that resolves to a script file of the repository gives `IMPORTS` from the importing `file` entity to the imported one, with the rule `import` and the record's range as evidence. Type-only imports count. `export … from` counts.

A specifier is resolved in this order:

1. **Relative:** the path as written, then with `.ts`, `.tsx`, `.js`, `.jsx`, then `index` with those, in that order. A written `.js` or `.jsx` also matches the `.ts` or `.tsx` file.
2. **Alias:** `paths` and `baseUrl` of the nearest `tsconfig.json` or `jsconfig.json` above the importing file, with `extends` and `references` followed inside the repository. With `references`, as in the Vite React template, the settings used are those of the referenced configuration whose `include` or `files` covers the importing file.
3. **Package of the repository:** the `name` in its `package.json`, with `exports` or `main` read as data.
4. **External:** a Node.js built-in module, or a package listed in a dependency field of a `package.json` above the importing file.
5. Otherwise unresolved, `module-not-found`.

Aliases set only in a bundler configuration, such as `vite.config.js`, are not read, because that file would have to be executed. They end at step 4 or 5.

| Target | Result |
| --- | --- |
| A file that F02 skipped | Unresolved, `skipped-target` |
| A file of the tree that is not a script, such as `.json`, `.css` or an image | Nothing. `.css` belongs to F10. |
| No string specifier, as in `require(name)` | Unresolved, `computed-module` |

A configuration that cannot be parsed, or that extends a file outside the repository, gives a `CONFIG_NOT_READ` limitation with its path. The rest is used.

### Names taken from a module

The names bound by `import`, `require` and `import()` are followed through export lists, `export … from`, `export * from`, `module.exports` and `exports.x`, to the declaration. A link points to the declaration, never to the file that only re-exports it. A cycle of re-exports ends.

For each name, `imported` is looked up in the module and then each of `members` in what that gives (F03). If a step fails, the reference is unresolved (`unknown-export`) and no other export of the same name is used. A failed import is reported once, at the import; the later uses of its binding report nothing.

Two `export * from` that give the same name, and two packages of the repository with the same `name`, are unresolved `ambiguous` with the candidates.

**An export with no entity of its own** is still followed into. With `export default { createOrder, getOrders }`, `export default new OrderService()` or `export default { list() {} }`, a member used by the importer links to the function or method it leads to. Only when the value itself is used, or a member leads to no entity, is it `no-entity`, as with `export default connect(mapState)(Page)`. When the exported value is a member that leads to no entity, read from a module-level entity, as in `export default slice.reducer` or `module.exports = slice.reducer`, the export stands for that entity: each use of it is a `REFERENCES` to it, also when it is called. The same holds for a property of an exported object, when the property leads to no entity: with `export default { cart: slice.reducer }`, a use of `cart` from that module is a `REFERENCES` to `slice`.

F03 records no name for `module.exports = require('./x')` or `module.exports = { User: require('./User') }`. F04 reads these two forms itself and follows them like other re-exports.

### Which edge

One use gives one type.

| Use | Type | Rule |
| --- | --- | --- |
| Call, `new` or tagged template of an entity | `CALLS` | `call`, `new` |
| A component, or a method of a class component, calls a custom hook (a `hook` entity, or a `variable` named like one). A hook that calls a hook gives `CALLS`. | `USES_HOOK` | `hook` |
| A component, or a method of a class component, uses an entity as a JSX tag or gives it to `createElement` | `RENDERS` | `jsx` |
| A JSX tag anywhere else, such as in `main.jsx` | `REFERENCES` | `jsx` |
| Any other use: a value passed or read, or a type | `REFERENCES` | `reference` |
| A class or interface `extends` or `implements` another | `REFERENCES` | `extends`, `implements` |
| `lazy(() => import('m'))` or `React.lazy(…)`: from that binding to the default export of `m` | `REFERENCES` | `lazy-import` |
| A class component and each of its own methods; any other class and its own constructor. This is not a use: it follows from the declaration. | `REFERENCES` | `member` |

These are not uses and give no edge: the name in its own declaration, which is `X.name` in `X.name = function …`, import and export clauses, `export default x`, and `module.exports` or `exports.x` assignments. A function that calls itself has a `CALLS` edge to itself.

**Members.** When `a.b` leads to an entity (a method, a static method, a member of a namespace import), the link goes to that entity only. When `b` is no entity and `a` is, `a` gets a `REFERENCES` link, as `app` does in `app.use(…)`. If `a.b` is also called, the call follows "Calls with no proven target".

### The source of a link (FR-10)

| Where the use is written | Source |
| --- | --- |
| A call or `new` | The innermost named function, component, hook or method, else the file (`enclosingEntity`) |
| Any other use, including a JSX tag, inside a named callable | That callable |
| Any other use outside a callable, in the declaration of a module-level `variable`, `type`, `interface`, `class` or class component | That declaration. For a destructuring, each of its variables. |
| Anywhere else | The file |
| `extends` and `implements` | The class or interface |
| `member` | The class or class component. The evidence is the range of the method. |

So in `export const Order = model('Order', OrderSchema)` the variable `Order` references `OrderSchema`, while a call of a project function there would belong to the file. Anonymous callbacks, including inline route handlers and test callbacks, belong to what encloses them.

### Calls with no proven target

All F04 dependencies have the status `resolved`. F04 makes no inferred link.

| Call | Result |
| --- | --- |
| A function or member of a package import or a global, such as `express.json()` or `console.log()` | External, even if the project has a method of that name |
| A member of a value that a package returned, such as `api.get()` after `const api = axios.create()` | A value of unknown type: the next two rows. `api`, being an entity, also gets `REFERENCES`. |
| A member of a project entity that is no entity, such as `Order.create()` or `ordersRouter.post()` | `REFERENCES` the object, and the call follows the next two rows |
| A member of a value whose type is unknown, such as `items.reduce()` or `res.status()`, and no `method` entity has that name | External |
| The same, and one or more `method` entities have that name | Unresolved, `unknown-receiver`, with all of them as candidates, also when there is only one |
| A member of a value that can be of more than one project type | Unresolved, `ambiguous`, with the candidates |
| A computed member of a project entity, `handlers[type]()` | `REFERENCES` the entity, and unresolved `computed-member` |
| A parameter or local value called directly, `callback()` | Nothing |

A member of unknown type that is read and not called reports nothing.

What a file with the role `test` (F02) sets a variable or property to is not counted for a use in a file with another role. For a use in a test file, what every file sets counts.

`externalCallCount` counts each call, `new`, tagged template and component JSX tag whose target is external. Intrinsic tags such as `div` and the `require` and `import()` calls themselves do not count.

### Evidence and unresolved references

Every dependency has at least one evidence range: the use, the import statement or, for `member`, the method. An `UnresolvedReference` has its source (as above; the file for a module), the expression cut with `shorten`, one of the reasons named here, its range and its candidates, sorted. It holds no other source text (NFR-02).

The same input in any order gives the same output (NFR-04).

### `mern-orders` (checked by hand against the fixture)

Base and head give the same F04 rows: the 19 `IMPORTS`, `CALLS` and `REFERENCES` rows of `expected.json`, and three more. In a real run F11 replaces them: the two of `Order` since its MongoDB part, the one of `createOrder` with its Express part. F04 alone still gives all three.

| Extra row | Why it is there | F05 AC16 today | What F11 does |
| --- | --- | --- | --- |
| `server/src/routes/orders.ts` file `REFERENCES` `createOrder` | `createOrder` is passed as a value in `ordersRouter.post('/', createOrder)` | **Not allowed. AC16 needs it.** | Moves it: `HANDLED_BY` from the endpoint replaces it |
| `createOrder` `REFERENCES` `Order` (variable) | `Order.create(…)`; `create` is no entity | Allowed, a link to `Order` | `WRITES` to the model replaces it |
| `Order` `REFERENCES` `OrderSchema` (variables) | An argument in `Order`'s declaration | Allowed, a link between the two | `USES_SCHEMA` replaces it |

The unresolved list is empty, as `expected.json` states.

## Changes F05 needs

F05 was written before F03. These go into a revision of the F05 spec, not into F04.

| # | Today | Needed |
| --- | --- | --- |
| 1 | `Stages.parse` is synchronous; `parseSources` returns a `Promise` | `parse` returns a `Promise`, so `runIndexing` and `indexRepository` become async, the runner awaits, and the fake stages and tests of AC13 follow |
| 2 | `SnapshotResult.packages` has `{ path, layer }`; `ParseInput.packages` has `{ folder, layer }` | One name. Recommended: `folder`, as F02 is not written yet |
| 3 | `ParseResult.records` is `unknown`; `ParsedSources` has `files: ParsedFile[]` | `ParseResult` is `ParsedSources`, so resolvers can read the records |
| 4 | No default parse stage | It passes `commitSha`, `packages` and `parsable` to `parseSources`. `ParsableFile` already matches `ParseFile`. |
| 5 | `SnapshotResult` holds no configuration files | Add the path and text of each `package.json`, `tsconfig*.json` and `jsconfig*.json`, and of each file reached from them by `extends` or `references`, from F02. Their text must not reach the index (extend AC14). |
| 6 | AC16 allows only missing rows and links to or from `OrderSchema` and `Order` | Also allow the file `REFERENCES createOrder` row, until F11 ships |
| 7 | Resolvers can only add; `assembleIndex` keeps every entity and link | F11 must be able to remove or replace a link, as well as an entity (F05 open question 2). Without it, AC16's full equality cannot hold after F11. |

## Edge cases

| Case | Expected result |
| --- | --- |
| Two packages each have `placeOrder`; only one is imported | A link to the imported one only |
| A binding shadows an imported name | No link to the import from inside that scope |
| Files that import each other | Both `IMPORTS` edges; resolution ends |
| A syntax error in the imported file, outside the target | Linked as usual |
| A syntax error inside the target | Unresolved, `no-entity` |
| A file F03 gave no entities (nested too deeply) | No link from or to it; an import of it is `no-entity` |
| A file nested more than 500 levels, where each `\|\|`, `&&` and `??` of a chain counts as a level (so about 500 terms), or with a chain of more than 400 variables set from one another, `const b = a; const c = b;` | The same, with a `PARSE_ERROR` limitation. The other files are linked as usual |
| A dependency is not installed and there is no `node_modules` | Its imports are external if the manifest lists it |
| No `package.json` or `tsconfig.json` at all | Relative imports resolve; other packages are `module-not-found` |

## Acceptance criteria

Each one can be checked by a test. Never renumber them.

- **AC1** (FR-11, FR-13) Given `mern-orders` base and head, then F04's `source, target, type, status` rows are exactly the 19 rows of `expected.json` named above and the three extra rows, the unresolved list is empty, every dependency has a non-empty evidence range checked by hand, and `warehouse` has no link in or out.
- **AC2** (FR-11, SRS §3.5) Given a JSX component that imports a TypeScript helper through an alias in `tsconfig.json`, and the same with `jsconfig.json`, then the component `CALLS` the helper with the call's range, and its file `IMPORTS` the helper's file.
- **AC3** (FR-11, SRS §3.5) Given two components that import a shared module, of which one calls one of its functions, then only that one has a link to the function; both files `IMPORTS` the module.
- **AC4** (FR-11) Given each step of module resolution (each extension, `index`, `.js` for `.ts`, `extends`, `references`, two packages with one name, a repository package with `main` and with `exports`, a built-in, a listed dependency), then the result is as listed. Given an alias set only in `vite.config.js`, a missing relative file and a `require(name)`, then each is unresolved with its reason and nothing is linked.
- **AC5** (FR-11) Given ES and CommonJS exports, a barrel with `export * from` and `export { a as b } from`, a namespace import, `require('m').x`, both `module.exports = require(…)` forms, a default-exported object, object with methods and `new` instance, an unnamed default function and a cycle of re-exports, then each use links to the declaration. Given two `export * from` with one name, then it is `ambiguous` and there is no link. Given methods and functions of an object assigned to `exports.x` or `module.exports.x`, or of a nested object, then each use links to the `method` entity.
- **AC6** (FR-13) Given an import of a name the module does not export, while another module does, then it is `unknown-export`, there is no link, and its uses add no entry.
- **AC7** (FR-11, FR-13) Given two functions with one name in two files and a shadowing parameter, then only the bound one is linked. Given two files with no `import` or `export`, where one calls a name declared only in the other, then there is no edge.
- **AC8** (FR-11) Given JSX and hooks: a component rendering a component, the same tag in a file that is no component, `createElement`, a class component's `render`, a component using a custom hook, a hook using a hook, and a `lazy` import, then each gives the type and rule in the table.
- **AC9** (FR-11) Given `extends` on a class and an interface and `implements`, then each is a `REFERENCES` from the class or interface with that rule. Given types in parameters, returns, annotations and another type, then each is a `REFERENCES` from the source in the table.
- **AC10** (FR-11) Given uses in an anonymous callback, a named nested function, a module-level variable (plain and destructured), a class field, a JSX tag in a module-level variable and module top level, then each link has the source in the table.
- **AC11** (FR-11) Given export statements and `module.exports = { a, b }`, then they give no edge. Given a function passed as a value, then there is a `REFERENCES`, not a `CALLS`.
- **AC12** (FR-13) Given each row of "Calls with no proven target", each with and without a `method` of the same name in the project, then the edge, the unresolved entry and the change to `externalCallCount` are as listed, no edge goes to a candidate, and candidates are sorted.
- **AC13** (FR-13, NFR-06) Given a sample with a hand-counted number of external calls, then `externalCallCount` equals it and no external reference is listed as unresolved.
- **AC14** (NFR-06) Given a skipped target, a default export with no entity, a declaration with a syntax error and an unreadable `tsconfig.json`, then each gives the reason or limitation named here and the other links are unaffected.
- **AC15** (NFR-01) Given a repository whose configuration and source files would write a marker when run, and a working directory whose `node_modules` holds a package that the source imports, then no marker is written and the output is the same as from an empty directory.
- **AC16** (NFR-02, NFR-04) Given the same input twice with files in another order, then the output is byte-identical once assembled; dependencies and unresolved references pass their contract schemas, and hold no source text beyond the cut expression.
- **AC17** (FR-11, SRS §3.3) Given a class component with a constructor, a `render` and a function-valued field, then it has one `REFERENCES` with the rule `member` to each. Given an ordinary class with a constructor and a method, then it has one to the constructor and none to the method. Given two classes of one name in a file, and a class nested in a method, then each links only to the methods written in its own body.
- **AC18** (FR-13) Given a name that is defined twice in each form of "Defined more than once", then its use has no link and is `ambiguous` with both as candidates, in the same file and from another one. Given a `var` without a value, one in another function, a static and an instance method, a getter and its setter, an overridden method and overloads, then the links stay. Given `exports.x` or a property that is set twice, then the use links to the last one.
- **AC19** (FR-11, FR-13) Given a function assigned to a property of an object, as controllers often are, and each way to export the object, then a call and a value passed link to the `method`, calls inside it start from it, and its own assignment gives no edge. Given a property that is set again by a statement of the file, then the use links to the last one. Given one that is also set in a block, in a function or by another file, then a call is `ambiguous` and has no link; what a test sets counts only for uses in tests. Given an object of the same name in another file, or a parameter of that name, then there is no link.

## Known limitations

- A function that is given another value by an assignment, `function x() {}` and then `x = other`, is still linked to the function. A `var` that takes two modules, `var x = require('./a')` and `var x = require('./b')`, is linked to the first.
- A property that is set through another name of the object (`const Y = X; Y.list = …`), by `Object.assign` or under a computed name does not count: a use of `X.list` still leads to what the file itself assigns.
- A call of a Mongoose schema function, such as `user.matchPassword()` or `User.findByLogin()`, is `unknown-receiver` with the method as candidate, never a link: the type of the value is not known.
- F04 does not trust the `local` of an `ExportRecord` or of `export * from`, which F03 lists as possibly wrong.
- A variable that has a value before it is given a module, `let x = null; x = require(…)`, is not followed: `x.f()` is counted as external.
- A project function called in a variable's declaration, `const total = compute()`, is called by the file, not by `total`, so users of `total` do not reach `compute` through calls.
- `export default mongoose.model(…)` and `module.exports = mongoose.model(…)` have no entity in F04. F11 makes the model entity for both forms, so this is a limitation of F04 alone, not of a real run.
- Files that share names without `import` or `require`, such as classic scripts or ambient global types in a `.d.ts`, are not linked.
- `const p = import('./x')` without `await` is a promise, whatever F03's record says: `p.foo` is not linked to `foo` of the module.
- Values passed through parameters, props or dependency injection are not followed. A function reached only that way has a link from where it is named, not from where it is called.
- A function exported by CommonJS and called on a value of unknown type is counted as external: only `method` entities are candidates.
- A property that is written in any file that is not a test counts, also by a script that the application never loads. It can make a call `ambiguous`, with no link.
- A class with no entity has no `member` link, such as one written inside a call, `memo(class extends Component { … })`, with or without a name, or one that a function returns.

## Open questions

None is BLOCKING.

1. **Unknown receivers. Decided by the owner on 2026-12-26:** unresolved only when a `method` entity has that name, otherwise external.
2. **References in a variable's declaration. Decided by the owner on 2026-12-26:** they belong to the variable; calls stay with the function or file.
3. Not blocking: the same rule is applied to `type`, `interface` and `class` declarations, so a change to a type reaches the types built on it. Recommended: keep.
4. Not blocking: a default export wrapped by a call, such as `connect(…)(Page)`, loses the link to `Page`. Recommended: keep as `no-entity`, and revisit if the accuracy check at G2 finds it often.
5. **Closed by decision [0005](../../decisions/0005-class-member-links.md):** nothing linked a class component to its own methods, so a change in `render` did not reach those who render the class. The `member` links do.
6. Not blocking (for F10): `app.use(require('./routes'))` and CSS module imports. F04 gives only `IMPORTS` for the first.

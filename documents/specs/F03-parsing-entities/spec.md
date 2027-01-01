# F03 — Parsing and entities

**Status:** Shipped <!-- Draft → Approved → Planned → Building → Verified → Shipped -->
Approved: spec, dhruvrajsinh9765, 2026-12-25
Approved: plan, Raj Mevawala, 2026-12-25
Amended: AC18, Raj Mevawala, 2026-12-25
Amended: exported objects, default exports, templated references and known limitations, Raj Mevawala, 2026-12-25
Amended: memo and forwardRef, names exported through a wrapper, export records without a local name and known limitations, Raj Mevawala, 2026-12-25
Amended: which names a wrapper exports and known limitations, Raj Mevawala, 2026-12-25
Amended: simpler wrapper rule, spread exports and known limitations, Raj Mevawala, 2026-12-25
Amended: memo around forwardRef and known limitations, Raj Mevawala, 2026-12-25
Amended: AC9 and AC13 leave out the known limitations, Raj Mevawala, 2026-12-25
Amended: what a require or import() reads, style rule names, AC9, AC13 and known limitations, Raj Mevawala, 2026-12-25
Amended: number and colour spelling in the content hash and AC9, Raj Mevawala, 2026-12-26
Amended: unquoted url() addresses under valid code that the grammars reject, Raj Mevawala, 2026-12-26
Amended: known limitations from verification added and three outdated ones removed, AC4 leaves them out, Raj Mevawala, 2026-12-26
Amended: known limitations for rare forms of `&` and `@tailwind`, Raj Mevawala, 2026-12-26
Amended: functions of Mongoose schemas, of objects assigned to `exports.x` and of nested objects, AC5 and known limitations, dhruvrajsinh9765, 2026-12-28
Amended: functions assigned to a property of an object, AC19 and known limitations, needed by F11, Raj Mevawala, 2027-01-01, to be approved with the pull request
**Requirements:** FR-09, FR-10
**Depends on:** F01 (Verified); decision [0001](../../decisions/0001-engine-language-and-parsers.md), accepted
**Owner:** Raj Mevawala

## Goal

Given the source files of one revision, the engine returns typed, source-located entities with stable keys, hashes and metrics, plus the records that the resolvers (F04, F10, F11) start from.

## In scope

- Parsing `.js`, `.jsx`, `.ts`, `.tsx`, `.html` and `.css` with `web-tree-sitter` (FR-09)
- Entities of kind `file`, `package`, `function`, `class`, `method`, `variable`, `interface`, `type`, `component`, `hook`, `document`, `style-rule` and `selector` (FR-10)
- Signatures, cyclomatic complexity, content hashes and ranges
- Records of imports, exports, HTML references and CSS imports, and the enclosing entity of any position
- Diagnostics for files that cannot be parsed fully and for code that is not analyzed

## Out of scope

- Reading Git, classifying files, roles, skip rules and limits (F02)
- Any `Dependency` or `UnresolvedReference` (F04, F10, F11)
- Entities of kind `endpoint`, `schema`, `model` and `collection`, and the entities of inline route handlers (F11)
- Assembling a `RepositoryIndex`, the graph and the runner output (F05)
- Deciding what changed between revisions (F06)
- Changes to `packages/contracts`

## Behaviour

### Input and output

The input is the commit SHA, the folders that hold a `package.json` with the layer of each, and for each file its path, package, layer, file type and text. F02 supplies these. F03 does not read Git or the file system for them, so F03 can be built and tested before F02.

The output is a list of `Entity` sorted by `id`, a list of `Limitation`, and engine-internal records that are not contracts:

- for each file, the grammar used (FR-09)
- imports: ES `import`, `export … from`, `import()` with a literal, and `require` with a literal, each with specifier, bound names and range. An `import()` or `require` with any other argument gives a record with its range and no specifier, so that F04 can report it as unresolved (FR-11, NFR-06)
- exports: local name, exported name and range, including `module.exports` and `exports.x`. There is no local name when the value has none in the file, as in `exports.total = compute()` or `exports.n = 5`. A spread in `module.exports = { … }` gives a record for the module (`=`) with no local name
- from HTML: script `src`, stylesheet `href`, and literal `id` and `class` values, with ranges. A template is what is written between `{{ }}`, `{% %}`, `{# #}`, `<% %>`, `<? ?>` or `${ }`. A `src` or `href` that a template fills in gives a record with no value, so that it can be reported as unresolved (NFR-06)
- from CSS: `@import` specifiers, with ranges
- the name position of each entity, which the resolvers use to join it to the TypeScript checker (M03)
- for a position in a file, the enclosing entity: the innermost named function, component, hook or method, or the file (FR-10, M03)

### What a `require` or `import()` reads

A bound name has `imported`, the name asked of the module (`*` for the module itself); `members`, the names then read from it in turn, left out when there are none; and `local`, the binding that holds the result, left out when no binding holds it.

| Written | `imported` | `members` | `local` |
| --- | --- | --- | --- |
| `const m = require('m')` | `*` | | `m` |
| `const u = require('./models').User` | `User` | | `u` |
| `const { ObjectId } = require('mongoose').Types` | `Types` | `ObjectId` | `ObjectId` |
| `const { models: { User } } = require('./db')` | `models` | `User` | `User` |
| `app.use(require('./routes').api)` | `api` | | |
| `const r = require('express').Router()` | `Router` | | |

Reading stops at a call. A computed index gives no name. Without `await`, what is read from `import()` belongs to the promise and is not recorded.

A resolver finds `imported` in the module, then each of `members` in what that gives. If a step cannot be resolved, the reference is unresolved; it is never matched to another export with the same name.

### Parsing (FR-09)

| File type | Grammar |
| --- | --- |
| `.js`, `.jsx` | JavaScript with JSX |
| `.ts` | TypeScript |
| `.tsx` | TSX |
| `.html` | HTML |
| `.css` | CSS |

Nothing is executed. A file with a syntax error gets a `PARSE_ERROR` limitation for each error location, with path and range. Its `file` or `document` entity is kept, as is every declaration that has no error inside it. A declaration that has one is left out. Other files are not affected (SRS §3.7).

### Which entities

| Kind | Made for |
| --- | --- |
| `file` | Each parsed `.js`, `.jsx`, `.ts`, `.tsx` and `.css` file |
| `document` | Each parsed `.html` file, instead of `file` |
| `package` | Each folder that holds a `package.json`, including `.` when the root has one |
| `function` | A function declaration, or a binding whose value is a function or arrow expression, at any depth; also a wrapped function (below) |
| `class` | A class declaration, or a binding whose value is a class expression |
| `method` | A method, getter, setter, constructor or function-valued field of a class, and a function property of an object that is bound at module level or exported, at any depth of nested object literals; also a function assigned to a property of such an object, or to `X.methods.name` or `X.statics.name` of a Mongoose schema (below) |
| `component` | A function or class that meets the component rule below |
| `hook` | A function named `use` followed by a capital letter or a digit |
| `interface`, `type` | An interface; a type alias or a TypeScript `enum` |
| `variable` | Any other module-level binding, one for each name in a destructuring |

- **Wrapped function:** a module-level binding to a call of a plain name, such as `asyncHandler(async (req, res) => {})`, that has exactly one function argument, written inline. For `memo` and `forwardRef` it is the first argument, and others may follow, such as the comparison of `memo`. The binding takes that function's parameters and body. A call on a value, such as `items.map(…)`, does not count and leaves a `variable`. `React.memo` and `React.forwardRef` count like `memo` and `forwardRef`. `memo` and `forwardRef` look through each other, so `memo(forwardRef(x))` wraps `x`.
- **Exported objects:** each function property of `module.exports = { … }` or `export default { … }` is an entity, and so is a function assigned to `module.exports.x` or `exports.x`. A wrapped function counts as a property of these objects and in `exports.x = …`, as it does in a binding. The function properties of an object assigned to `exports.x` or `module.exports.x` are `method` entities, and a wrapped function counts there too.
- **Nested objects:** the function properties of an object literal written inside one of these objects, or inside an object bound at module level, are `method` entities. A property with a computed name is left out, with everything under it.
- **Assigned functions:** a statement of the file itself, `X.name = …`, gives a `method` entity when the value is a function or arrow expression. `X` must be a module-level binding of the same file to an object literal, as in `const UserController = {}`, also an empty or a typed one. Its range is the statement. The entity stands beside the functions written in the object, and a name that is set again gets `#2`.
- **Mongoose schema functions:** a statement of the file itself, `X.methods.name = …` or `X.statics.name = …`, gives an entity when the value is a function or arrow expression. `X` must be a module-level binding of the same file to `Schema(…)` or `m.Schema(…)`, with or without `new` and type arguments, as in `new Schema<IUser>(…)`.
- **Exporting through a wrapper:** `export default memo(App)` and `module.exports = memo(App)` export `App`. `memo`, `forwardRef`, `React.memo` and `React.forwardRef` export the name they are given as their first argument, whatever it is. Another wrapper, a call of a plain name with one argument, exports it only when it starts with a capital letter and is a function or class declared in the same file, so `start(PORT)` and `io(SOCKET_URL)` export nothing by name. The same holds for a property of an exported object, such as `{ Card: memo(Card) }`.
- **Wrapped default export:** the function written inside `export default memo(…)` or `module.exports = memo(…)`, or `forwardRef`, is an entity, exported, with its own name or `default`.
- **Component** (FR-10): the name starts with a capital letter, and the function returns JSX or a `createElement` call, also when wrapped. "Returns" covers any of its own `return` expressions: JSX or `createElement` directly, in a branch of a conditional, on the right of `&&`, `||` or `??`, in the callback of a `map`, or through a local variable that is assigned one of these. JSX that is only passed to another call or returned by a nested named function does not count. A class is a component when it extends React `Component` or `PureComponent`. Its methods stay `method` entities.
- A local variable that is not a function is not an entity. Anonymous callbacks, including test callbacks, are not entities: what they contain belongs to the enclosing named callable, or to the file.
- A binding made by `require` or `import` is an import record, not a `variable`.
- A binding that holds a Mongoose schema or model is a `variable` here. F11 replaces it with a `schema` or `model` entity.
- F03 does not recognize routes. An inline handler is an anonymous callback here. F11 creates its entity, names it after the composed route, and takes over the calls inside it. This is where the FR-10 sentence "name an inline route handler after its route" is met.

### Names, keys and positions

Keys, IDs, duplicate numbering, percent-encoding and ranges follow F01 and use the functions in `contracts`. F01 fixes `qualifiedName` for the kinds in `mern-orders`. F03 adds:

| Case | `qualifiedName` |
| --- | --- |
| Method | `Class.method`, or `object.method` |
| Function property of `export default { … }` | `default.name`, kind `method` |
| Function property of `module.exports = { … }` | `name`, kind `function` |
| `module.exports.x = …` | `x` |
| Nested named function, component or hook | `outer.inner` |
| Declaration inside a namespace | `Namespace.name` |
| Anonymous default export, or `module.exports =` an anonymous function or class | `default` |
| `exports.x = …` a function | `x` |
| Function property of `exports.x = { … }` or `module.exports.x = { … }` | `x.name`, kind `method` |
| Function property of a nested object | The names that lead to it, kind `method`: `api.users.list` for `const api = { users: { list() {} } }`, also under `exports.api`; `default.users.list` in `export default { … }`; `users.list` in `module.exports = { … }` |
| `X.name = …` a function, where `X` is an object of the file | `X.name`, kind `method` |
| `X.methods.name = …`, `X.statics.name = …` of a schema | `X.methods.name`, `X.statics.name`, kind `method` |
| Computed method name | No entity |
| Style rule with no class or ID | The selector written one way: comments left out, one space around `>`, `+` and `~`, `, ` after each comma, a descendant combinator as one space, and attribute values in double quotes. What is inside `:nth-child()` and similar is kept, with whitespace collapsed. |

- `name` is the last part of the declaration's name. For a file or document it is the file name.
- Overload signatures and their implementation are one entity. Its range and signature are the implementation's.
- A declaration's range starts at its decorators, `export` keyword or declaring keyword, whichever comes first, and ends after its last token. A `file` or `document` range covers the whole text.
- A package entity has `path` and `qualifiedName` equal to its folder, the range 1:1 to 1:1, and the layer given for its package.
- Any other entity has the layer of its file.
- `exported` is true when the binding is exported by `export`, an export list, a default export, `module.exports` or `exports.x`. It is false for methods and nested declarations.

### Signatures and complexity

- `signature` is set on `function`, `method`, `hook` and function `component` entities, with `buildSignature` from `contracts`. It holds no default values, at any depth: in a destructured parameter such as `{ key = 'abc123' }` each default is written `= …`. A rest parameter keeps its `...`. Whitespace in a signature, line endings included, is collapsed to one space (NFR-02, NFR-04).
- `complexity` is set on the same kinds. It starts at 1 and adds 1 for each `if`, `for`, `for-in`, `for-of`, `while`, `do`, `case` other than `default`, `catch`, conditional expression, `&&`, `||` and `??`. Optional chaining does not count. Anonymous callbacks add to the enclosing callable. Named nested functions count for themselves only.

### Content hash

The hash is SHA-256, in hex, over the entity's syntax tokens.

- Excluded: comments, whitespace, optional semicolons, trailing commas, the choice of quote, quotes on an object key that does not need them, a leading `|` or `&` in a type, and parentheses that do not change meaning, such as around a single arrow parameter or multi-line JSX. Also excluded: another spelling of the same number (`.5` and `0.5`, `1.50` and `1.5`, `0XFF` and `0xff`), and in CSS the letter case of units and of hex colour values. An ID in a selector, in `url()` or in `element()`, and the text of a string, keep their case.
- Whitespace that carries meaning stays: the CSS descendant combinator (`.a .b` differs from `.a.b`), and text in JSX and HTML, which is compared as the page would render it, so whitespace inside `<pre>` counts.
- **Own tokens only:** the whole declaration of a contained entity is left out of its parent's tokens, with no placeholder. So editing, adding, removing or reordering a method changes that method only, not its class or file.
- Variables from one destructuring each cover the whole declarator, so a change to its value changes all of them.
- A `package` hash is taken over no tokens. Changes to manifests are reported by F02 (FR-07).

### CSS

- One `selector` entity for each class or ID name in a stylesheet, such as `.banner` or `#total`. `.a .b` gives `.a` and `.b`.
- Its range is the first rule that mentions it. Its hash covers every rule that mentions it: selector text, declarations and enclosing at-rule conditions.
- A `style-rule` entity is made only for a rule with no class or ID, such as `body`. Steps inside `@keyframes` are not rules.
- The `file` hash of a stylesheet covers what belongs to no rule: `@import`, `@font-face`, `@keyframes` and other top-level at-rules.
- `details` is `{ type: 'style', selector }`.

### HTML

- One `document` entity for each file. Its hash covers the whole document.
- Code in an inline `<script>`, an inline `<style>` or an event attribute is not analyzed. Each file that has any gets an `INLINE_CODE_NOT_ANALYZED` limitation (NFR-06).

### Hand-over to F11

F03 exposes the function that builds an entity (range, signature, complexity and hash) from a callable syntax node. F11 uses it for an inline route handler, and removes the handler's tokens and branches from the hash and complexity of the enclosing entity.

### Valid code that the grammars reject

A plain `&` in JSX text, `&` or `<` followed by a space in HTML text, `export type *` and `export default abstract class` are parsed correctly by giving the parser a copy with that character or word replaced. So is a CSS address in `url()` without quotes, such as `url(../a.png)`. Ranges, hashes and records are those of the file.

Known limitations, each reported as `PARSE_ERROR`:

- HTML: an element left open at the end of the file, such as a last `<p>`; `<=` in text; an unquoted attribute value with `&` in it, such as `href=?a=1&b=2`.
- TypeScript: variance annotations (`class B<in out T>`), and a property with all of `abstract override readonly`.
- CSS: `@import` with both `layer()` and `prefix()`, as in `@import "a" layer(x) prefix(y)`; a decimal keyframe step such as `33.3%`; an empty custom property (`--x:;`); a range condition, as in `@media (width >= 400px)` or `@container (inline-size > 400px)`.
- CSS: the attribute flags `i` and `s`, as in `a[type="x" i]`; an empty fallback, `var(--a,)`; `! important` with a space; `if(style(…))`; `@page :first`; `@custom-media --m (min-width: 1px)`; `@container` nested in a rule; `@value primary: #BF4040;`; `@unknown "x";`.
- CSS: `*zoom: 1`; `b: c !ie`; `filter: progid:…(startColorstr="#000", GradientType=0)`; `<!-- … -->` around rules; a value in braces, `--x: { y: z }`; a comment left open at the end of the file; a `;` after a rule, as in `.a { b: c };`, where the rule is kept.
- CSS: `&` written straight after a class, as in `.dark& { }`; a second `&` with only a space, or nothing, before it, as in `& & { }` or `&& { }`; `&` straight after `]` or `)`, as in `[x]& { }` or `:not(.c)& { }`; `&` written straight after an element, ID or pseudo-class, as in `div& { }`, `#m& { }` or `.a:hover& { }`; `*& .c { }`.
- CSS: `@tailwind utilities` without its `;`.
- CSS: in a string continued with `\` at the end of a line, a change of a `url(…)` address changes no hash.
- TypeScript: a comment between `?` and `:` of an optional parameter, as in `function f(a? /* c */ : number) {}`, which loses the function.
- A file nested too deeply to analyze, such as CSS rules more than 256 deep. It gives no entities, and the other files are still analyzed.

Known limitations that give no `PARSE_ERROR`:

- The functions of an object assigned to `export =` are not entities.
- Other ways to give an object functions make no entity: a wrapped function such as `X.name = asyncHandler(…)`, `X['name'] = …`, a deeper property `X.a.b = …`, two assignments in one statement, `Object.assign(X, { … })`, an assignment in a block or function, and an object that is imported, returned by a call, or also assigned to `module.exports` or `exports.x` where it is declared.
- Other ways to give a schema functions make no entity: `X.methods = { … }`, `X.method('x', fn)`, `new Schema(…, { methods })`, two assignments in one statement, and a schema that is imported or passed as a parameter.
- An object bound to a name and another one exported under that name, as in `const api = { get() {} }` and `exports.api = { get() {} }`, give two entities with one name, and the second gets `#2`.
- A method whose decorator has a syntax error is kept.
- Only the statements of the file itself export. An assignment to `module.exports` inside a block, such as `if (…) module.exports = app`, gives no record.
- A function exported inside a `namespace` is marked `exported`, though the file may not export the namespace.
- Comma-joined assignments, such as `exports.a = 1, exports.b = fn;`, give no record and no entity.
- Quotes on a decimal object key, such as `{ '1.5': 1 }`, and a `;` after a namespace change a hash.
- A string as an export name is not always recorded as written: `export { x as "" }` records `x`, and `export * as "a b"` keeps the quotes.
- A wrapper whose callee is itself a call, such as `export default connect(mapState)(Page)`, exports nothing by name.
- A few records can name a local that does not match: a class written in an exported object (`{ Model: class Order {} }`), a function declared inside a block, and a name shared by two functions of the file.
- The callback of a `map` does not see the variables of the function around it, so a component that returns one only from there is a `function`.
- Spacing inside a CSS value, or inside `:nth-child()` and similar, such as `10px / 20px` or `2n + 1`, can change a selector's hash.
- Inline `<script>` and `<style>` are compared as written, apart from outer whitespace and line endings, so a comment or reindentation inside them changes the document hash.
- Line breaks between elements inside an inline `<svg>` change the document hash.
- A template that contains its own closing mark, such as `${ {a:1}.a }`, leaves some of its text as class names.
- Thousands of nested `require` calls or blocks take several seconds or more.
- `const p = import('./x')` and `const { a } = import('m')`, without `await`, record the bound names as if they held what the module holds.
- `const { Component: C } = require('react'); class X extends C {}` gives a `class`, not a `component`.
- `export * from './a'` records a bound name whose `local` is `*`.
- A name assigned after its declaration, as in `let Sentry; Sentry = require('@sentry/node')`, is not recorded as bound.
- Some layout that renders alike changes a hash: moving the text of `<button type=button>Save</button>` to its own line; several spaces in one line of JSX text, `<p>a    {n}</p>` against `<p>a {n}</p>`; spacing in an HTML `style` attribute, `style="color:red;margin:0"`; a number right after `/`, `12px/1.50` against `12px/1.5`.
- Re-indenting a template literal, such as a `gql` query, changes the hash, because the string differs.
- Swapping two CSS rules changes no hash, the file's included, although the later rule wins.
- `layer(x)`, `source(x)` or `prefix(x)` as a declaration value hashes differently with and without the `;` after it.
- Some broken or contrived stylesheets take the square of their size in time: 200 KB of `layer(a)` with no `;` takes about 2 s, and 200 KB of `\"` in a string left open about 7 s.

Also rejected, with a `PARSE_ERROR`: `export import A = require(…)`, and a `;` after a nested CSS rule.

## Edge cases

| Case | Expected result |
| --- | --- |
| Empty file | Its `file` or `document` entity and no limitation |
| File with a byte order mark or CRLF line endings | Ranges follow F01; hashes equal those of the same file with LF and no mark |
| Every declaration in a file is inside a syntax error | Only the `file` entity, with `PARSE_ERROR` |
| File type that is none of the six | No entity; F02 decides whether to report it |
| Signature longer than 200 code units | Cut and marked truncated |
| Two declarations with the same key in one file | `#2` in source order |
| A `.js` file that contains JSX | Parsed as JavaScript with JSX; components are recognized |
| The same class name in two stylesheets | Two `selector` entities with different keys. F03 links neither. |

## Acceptance criteria

- **AC1** (FR-09) Given one file of each of the six types, when they are parsed, then each records the grammar in the table above and none has a limitation.
- **AC2** (FR-09) Given a broken `.ts` file with two intact functions and one with a syntax error inside it, next to a valid file, then the result holds the file entity, the two intact functions, a `PARSE_ERROR` with path and range, no entity for the broken function, and the valid file's entities.
- **AC3** (FR-10) Given `mern-orders` base and head, then the entity keys equal those in `expected.json`, except that there is no `endpoint` entity, and `OrderSchema` and `Order` are `variable` entities in place of `schema` and `model`.
- **AC4** (FR-10) Except for the cases under "Known limitations": given a hand-written sample with each row of "Which entities", then each has the listed kind and qualified name. This includes a wrapped function, the exported object forms, and a component for each way of returning JSX.
- **AC5** (FR-10) Given these inputs, then: a capitalised function that returns no JSX, or only passes JSX to another call, is a `function`; a function named `user` is a `function`, not a `hook`; `const ids = items.map(i => i.id)` is a `variable`; a local non-function variable, an anonymous callback, a `require` binding, a computed method and `X.methods.y = function () {}` where `X` is not a schema give no entity; `router.post('/x', (req, res) => {})` gives no `endpoint` and no handler entity.
- **AC6** (FR-10) Given each row of the names table, overload signatures and two same-named functions in one file, then the keys are as described.
- **AC7** (FR-10) Given each export form, including the `module.exports` object forms, then `exported` is true for the exported binding and false for a method, a nested function and an unexported binding.
- **AC8** (FR-10) Given hand-counted functions with every counted construct, optional chaining, an anonymous callback and a named nested function, then each `complexity` equals the hand count, and classes, interfaces and variables have none.
- **AC9** (FR-10) Except for the cases under "Known limitations": given two versions of a file that differ only in comments, whitespace, semicolons, trailing commas, quotes, removable parentheses, number spelling, the letter case of CSS units and hex colours, object-key quotes, a leading `|` and line endings, then every entity has the same key and hash in both. Given `.a .b` and `.a.b`, or a changed space inside `<pre>`, then the hashes differ.
- **AC10** (FR-10) Given an edit inside one method, then only that method's hash changes. Given a function added, removed or moved, then no other entity's hash changes. Given an edit outside every named declaration, then only the file's hash changes. Given an edit to the value of a destructuring, then every variable from it changes.
- **AC11** (FR-10) Given a stylesheet with `.banner`, `.a .b`, `#total`, a `body` rule, a class used in two rules and a rule inside `@media`, then the `selector` and `style-rule` entities are as described, and editing one declaration or the media condition changes exactly the hashes of the entities whose rules it touches and not the file's. Editing an `@font-face` rule changes only the file's.
- **AC12** (FR-09, FR-10) Given an HTML file with a script, a stylesheet link, ids, classes and an inline script, then it has one `document` entity, the reference records with ranges, and one `INLINE_CODE_NOT_ANALYZED` limitation.
- **AC13** (FR-10) Except for the cases under "Known limitations": given each import and export form listed under "Input and output", then each gives a record with its specifier, names and range, and no entity. A non-literal `import()` or `require` gives a record with a range and no specifier. Given each row of "What a `require` or `import()` reads", then the bound names are as listed.
- **AC14** (FR-10) Given a position inside an anonymous callback in a named function, then the enclosing entity is that function. Given a position outside any callable, then it is the file.
- **AC15** (FR-10) Given the same input twice, with the files in a different order, then the serialized output is byte-identical, every entity passes `EntitySchema`, and no entity or record holds a body, a comment or a default value.

- **AC16** (FR-10, NFR-02) Given typed, destructured, rest and defaulted parameters, a nested default and a multi-line type with CRLF, then each signature holds names, types and return type, writes each default as `= …`, holds no default value and is the same as with LF.
- **AC17** (FR-10) Given hand-counted declarations with `export`, decorators and overloads, a file and a document, then each range equals the hand count.
- **AC18** (FR-10) Given a callable node passed to the exposed function, then it returns the same signature and complexity as for a declared function with the same parameters and body, and its hash changes when its parameters or body change, but not with its layout or comments.
- **AC19** (FR-10) Given functions assigned to a property of an object of the file, then each is a `method` `X.name` with the range of its statement and its own complexity, is not exported, and an edit inside one changes only its hash. Given a value, a name, a wrapped function, a deeper, computed or bracketed property, an assignment in a block or function, or an `X` that is no module-level object literal of the file, then there is no entity.

## Open questions

None is BLOCKING.

- Not blocking: a parameter's type text in a signature can itself be long. The 200 code unit limit from F01 applies.
- Not blocking: whether F06 needs a hash of the declarations of a class or interface apart from their bodies. F06 can raise it.

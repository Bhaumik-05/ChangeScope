# F03 — Plan

## Approach

One asynchronous function, `parseSources(input)`, in `packages/engine/src/parse/`. It parses each file with `web-tree-sitter`, walks each tree and returns sorted entities, limitations and per-file records (grammar, imports, exports, HTML references, CSS imports, name positions, enclosing ranges). It reads no files and no Git.

One walker finds declarations for JavaScript and TypeScript. CSS and HTML have their own small extractors. All of them share one entity builder and one hasher, and F11 reuses the builder.

The hash is taken over a **normalized syntax tree** (node types and token texts), not over a flat list of tokens. A flat list gives `return a` and `return`, newline, `a` the same hash. With the tree, parentheses can be removed safely, because grouping is already in the structure.

Rejected: tree-sitter query files (`.scm`). The rules depend on context (module level, own `return` expressions, contained declarations), which would still need code around each query.

## Experiments

Run on 2026-12-25 outside the repository, with `web-tree-sitter` 0.27.3 and the installed grammars.

| Checked | Result |
| --- | --- |
| Offsets | `startIndex` counts UTF-16 code units and includes a byte order mark, as `rangeOf` expects |
| Error inside one declaration (bad expression, parameter, JSX, template, `{ @@@ }`) | Only that declaration has `hasError`; its neighbours are intact |
| Unclosed brace, string or block comment | The rest of the file is inside one broken node. After an unclosed brace, later declarations are still parsed, nested inside it |
| CSS `color: ;` | `hasError` is true but there is no `ERROR` or `MISSING` node |
| HTML `<p>` with no end tag | No error |
| Leaf tokens | Not enough: the `10` of `10px`, the digits of `#fff` and `-1.5` are in no leaf |
| CSS `.a .b` | The space has no node; the node type `descendant_selector` carries it |
| HTML text | Nodes are trimmed, also inside `<pre>`, so text must come from the source between tags |
| Method decorators | Siblings before the method in `class_body`, not children of it |
| Parsing 300 kB | About 0.1 s |

## Choices that fill gaps in the spec

| Topic | Choice |
| --- | --- |
| Error location | Each `ERROR` or `MISSING` node; otherwise the deepest node with `hasError` |
| After an unclosed brace | Kept as parsed. A broken node that is a recognized declaration prefixes the names inside it (`b.c`); one that is not adds nothing (`c`). Non-function variables after the break are lost, as they look local |
| Declarations without a body (`declare function`, abstract method) | An entity. If an implementation with the same key follows, they are one entity |
| Range of a declaration | Ends before a trailing `;`. A statement with several declarators gives each variable its declarator's range |
| Parentheses | Dropped, except around code with a `?.` that the parent reads on from (a property, index, call or `!`), where `(a?.b).c` differs from `a?.b.c`. `return (a?.b)` is `return a?.b` |
| Text in the hash | Any non-blank text between child nodes is a token. JSX text follows React's whitespace rule. CSS descendant selectors keep their node type |
| HTML whitespace | Verbatim in `<pre>` and `<textarea>`. Elsewhere a run becomes one space, and is dropped next to the tag of a block element (a fixed list) |
| Line and column | A line index built once per file. `rangeOf` rescans from the start on each call, which is too slow for a 1 MB file. A test compares the two |
| Wrapped `exports.x = wrap(…)` | Counts, like a module-level binding |
| `memo(forwardRef(…))` | `memo` and `forwardRef` look through each other (changed after verification; see the spec) |
| Base class of a component | `React.Component`, or a name that the file takes from `react` |
| Nested CSS rules | Part of the rule around them: no style rule of their own. A class in a nested rule gets a selector, hashed with the selectors around it |
| Input `fileType` | The extension without the dot: `js`, `jsx`, `ts`, `tsx`, `html`, `css`. F02 must supply the same values |

No decision record: hashes are only compared between indexes made by the same engine version, so these choices are cheap to change.

## Files

| Path | Change |
| --- | --- |
| `packages/engine/src/parse/types.ts` | New: input, output and record types |
| `packages/engine/src/parse/grammars.ts` | New: load the grammars once, parse, free trees |
| `packages/engine/src/parse/positions.ts` | New: line index |
| `packages/engine/src/parse/nested.ts` | New: overload folding, and what the declarations inside a node take from it |
| `packages/engine/src/parse/selector.ts` | New: the text of a style rule selector, written one way |
| `packages/engine/src/parse/spelling.ts` | New: one spelling for numbers and CSS hex colours |
| `packages/engine/src/parse/repair.ts` | New: the workarounds for valid code that the grammars reject |
| `packages/engine/src/parse/stack.ts` | New: walking large trees without overflow |
| `packages/engine/src/parse/errors.ts` | New: error nodes to `PARSE_ERROR` |
| `packages/engine/src/parse/entity.ts` | New: entity builder, key numbering |
| `packages/engine/src/parse/callable.ts` | New: the builder for functions and methods, which F11 reuses |
| `packages/engine/src/parse/{hash,normalize}.ts` | New: normalized tree and SHA-256 |
| `packages/engine/src/parse/{script,script-entities,css,html}.ts` | New: extractors |
| `packages/engine/src/parse/{names,component,signature,complexity,records}.ts` | New: the JavaScript and TypeScript rules |
| `packages/engine/src/parse/parse-sources.ts` | New: `parseSources` |
| `packages/engine/src/parse/enclosing.ts` | New: `enclosingEntity` |
| `packages/engine/src/index.ts` | Export them |
| `packages/engine/test/parse/*.test.ts` | New; samples are inline strings |

## Contract changes

None.

## Tasks

Each task fits in one session and one commit, and leaves the build passing. All test paths are under `packages/engine/test/parse/`.

- [x] **T1** End to end: input and output types, grammar loading, line index, `file`, `document` and `package` entities with a first version of the hash, `PARSE_ERROR`, sorted output. Runs on `mern-orders`. Test: `parse-sources.test.ts`. Covers: AC1
- [x] **T2** JavaScript and TypeScript declarations: functions, classes, methods, variables, interfaces, types; names, keys, duplicates, overloads, ranges, `exported`, broken declarations left out, and the functions of exported objects, which AC6 and AC7 need. Test: `declarations.test.ts`. Covers: AC2, AC6, AC7, AC17
- [x] **T3** Components, hooks and wrapped functions. Test: `kinds.test.ts`. Covers: AC4, AC5
- [x] **T4** Signatures and complexity. Test: `metrics.test.ts`. Covers: AC8, AC16
- [x] **T5** Script hashing: normalization and own tokens only. Test: `hash.test.ts`. Covers: AC9 (script files), AC10
- [x] **T6** CSS: selectors, style rules, file hash, imports, hash rules. Test: `css.test.ts`. Covers: AC4 (selector and style-rule rows), AC6 (style rule name), AC9 (`.a .b`), AC11
- [x] **T7** HTML: document hash, references, inline code limitation. Test: `html.test.ts`. Covers: AC9 (`<pre>`), AC12
- [x] **T8** Import and export records, name positions, enclosing entity. Test: `records.test.ts`. Covers: AC13, AC14
- [x] **T9** Acceptance: keys of `mern-orders` base and head, byte-identical output, schema check, no bodies or defaults, the builder exposed for F11. Tests: `acceptance.test.ts`, `callable.test.ts`. Covers: AC3, AC15, AC18

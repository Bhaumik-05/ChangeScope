# Tree-sitter — Introduction for ChangeScope

> Implementation language: Python 3.12.10. Input languages: JavaScript and TypeScript. Scope: backend source code analysis.

## 1. What is Tree-sitter?

Tree-sitter is a parsing library that converts source code into a **concrete syntax tree (CST)**. This tree represents the grammatical structure of code in a form that a program can traverse and inspect.

Think of it as a bridge between raw source code and structured information. Instead of searching for functions using regular expressions, ChangeScope can inspect actual syntax nodes.

```mermaid
flowchart LR
    A[JS or TS source code] --> B[Tree-sitter parser]
    B --> C[Syntax tree]
    C --> D[Python extraction logic]
    D --> E[Functions, imports, calls and locations]
```

Python is the language in which we write the analysis engine. JavaScript and TypeScript are the languages being analyzed. We do not need to execute the input code.

## 2. How does parsing work?

A grammar defines the syntax rules of a programming language. Tree-sitter uses a language-specific grammar to recognize structures such as declarations, expressions and statements.

Consider this JavaScript code:

```javascript
function add(a, b) {
    return a + b;
}
```

A simplified tree of its named nodes looks like this:

```text
program
└── function_declaration
    ├── identifier: add
    ├── formal_parameters
    │   ├── identifier: a
    │   └── identifier: b
    └── statement_block
        └── return_statement
            └── binary_expression
                ├── identifier: a
                └── identifier: b
```

The tree also contains anonymous syntax nodes, such as punctuation and operators, which are omitted above. Unlike a conventional AST, a Tree-sitter CST preserves much of the concrete syntax. For ChangeScope, we can extract a smaller, AST-like representation from it.

## 3. Setting up Tree-sitter in Python

Using the team's Python environment and `uv`:

```powershell
uv init --python 3.12.10
uv add tree-sitter tree-sitter-javascript tree-sitter-typescript
```

Run `uv init` only if the Python project has not already been initialized. The packages provide the Python bindings and compiled language grammars.

```python
from tree_sitter import Language, Parser
import tree_sitter_javascript as tsjs
import tree_sitter_typescript as tsts

JS = Language(tsjs.language())
TS = Language(tsts.language_typescript())
TSX = Language(tsts.language_tsx())

parser = Parser(TS)
source = b"function add(a: number, b: number) { return a + b; }"
tree = parser.parse(source)
print(tree.root_node)
```

Use the JavaScript grammar for `.js`, `.mjs`, `.cjs` and `.jsx`; use the TypeScript grammar for `.ts`, `.mts` and `.cts`, and the TSX grammar for `.tsx` if supported by the project scope. Grammar selection is based on the input file, not the implementation language.

These examples use the modern Python binding API. Resolve and lock compatible package versions with `uv.lock` before team-wide use; the examples have not been executed against installed packages here.

## 4. Nodes and source locations

Every syntax node describes a particular part of the source file.

| Property or method | Meaning |
|---|---|
| `node.type` | Grammar-defined node category |
| `node.named_children` | Children excluding anonymous syntax tokens |
| `node.children` | All immediate children |
| `node.start_byte`, `node.end_byte` | Byte offsets; end is exclusive |
| `node.start_point`, `node.end_point` | Zero-based row and byte column |
| `node.child_by_field_name("name")` | Retrieve a grammar-defined field |
| `node.has_error` | Whether the node or its descendants contain syntax errors |

```python
root = tree.root_node
function = root.named_children[0]
name = function.child_by_field_name("name")
print(source[name.start_byte:name.end_byte].decode("utf-8"))
```

Output: `add`.

**Why locations matter:** Git diff tells us which lines changed. Tree-sitter tells us which function or class occupies those lines. ChangeScope connects these two pieces of information.

Keep source text as bytes while slicing nodes. Python string indices and UTF-8 byte offsets are not interchangeable. Convert zero-based rows to one-based Git line numbers, respecting exclusive end positions.

## 5. Traversing the tree

Tree traversal is essentially DFS, just like traversing a tree in DSA.

```python
def walk(node):
    yield node
    for child in node.named_children:
        yield from walk(child)

for node in walk(tree.root_node):
    if node.type == "function_declaration":
        name = node.child_by_field_name("name")
        if name is not None:
            print(source[name.start_byte:name.end_byte].decode())
```

Important node categories for ChangeScope include:

| Node type | Information extracted |
|---|---|
| `function_declaration` | Named functions |
| `arrow_function` | Arrow functions, often assigned to variables |
| `variable_declarator` | Variable names and initializers |
| `class_declaration` | Classes |
| `method_definition` | Class/object methods |
| `import_statement` | ES module imports |
| `export_statement` | ES module exports |
| `call_expression` | Function and method calls |
| `member_expression` | Property access such as `service.login` |

Node names and fields are grammar-specific. Inspect both grammars when implementing extraction. A CommonJS `require()` is a call expression, not an import statement.

## 6. Tree-sitter queries

Queries are structural patterns that select particular nodes from a syntax tree. They are useful when extracting specific entities without manually checking every node type.

```python
from tree_sitter import Query, QueryCursor

query = Query(TS, """
(function_declaration
  name: (identifier) @function.name) @function
""")

captures = QueryCursor(query).captures(tree.root_node)
for node in captures.get("function.name", []):
    print(source[node.start_byte:node.end_byte].decode())
```

`@function.name` is a capture label. This query finds named function declarations, not every possible kind of function. Add patterns for arrow functions, methods and other supported constructs as development progresses.

Start with DFS to understand the tree, then use queries where they simplify extraction.

## 7. How Tree-sitter helps ChangeScope

### 7.1 Extract code entities and dependency candidates

```typescript
import { findUser } from "./user.repository";

export function getUser(id: string) {
    return findUser(id);
}
```

Tree-sitter can extract the import path, imported name, function declaration, call expression and source locations. ChangeScope can normalize them into records such as:

```json
{
  "file": "user.service.ts",
  "functions": ["getUser"],
  "imports": [{"name": "findUser", "source": "./user.repository"}],
  "calls": [{"caller": "getUser", "calleeText": "findUser"}]
}
```

This is an illustrative extraction format, not a finalized schema. The call is a **dependency candidate**, not yet a proven link to a particular declaration.

### 7.2 Detect symbol-level changes

Suppose Git reports:

```diff
 function calculateTax(amount) {
-    return amount * 0.18;
+    return amount * 0.20;
 }
```

Git identifies changed lines. Tree-sitter identifies their enclosing function. Comparing old and new syntax trees can further distinguish body changes, signature changes, additions and deletions.

```mermaid
flowchart TD
    A[Base commit] --> C[Old source and syntax tree]
    B[Target commit] --> D[New source and syntax tree]
    A --> E[Git diff]
    B --> E
    C --> F[Map old changed lines to entities]
    D --> G[Map new changed lines to entities]
    E --> F
    E --> G
    F --> H[Match entities and classify changes]
    G --> H
```

Use the old tree for removed lines and the new tree for added lines. Deleted functions may only exist in the old snapshot. Tree-sitter does not automatically match functions across commits; ChangeScope must implement that logic.

### 7.3 Extract backend endpoints

```javascript
router.get('/users/:id', getUser);
```

Tree-sitter can identify the member expression `router.get`, the string argument and the handler identifier. ChangeScope can use these as candidates for an Express endpoint record. Verifying that `router` really is an Express router and resolving `getUser` require additional analysis.

### 7.4 Support impact analysis

```mermaid
flowchart LR
    A[GET /users/:id] -->|CALLS| B[getUser]
    B -->|CALLS| C[findUser]
```

If `findUser` changes, ChangeScope traverses incoming dependency edges to identify potentially affected callers and endpoints. Tree-sitter supplies syntax evidence; graph construction and reverse BFS are our own algorithms.

## 8. What Tree-sitter cannot do by itself

| Task | Tree-sitter alone |
|---|---|
| Parse JS/TS source | Yes |
| Identify functions and calls | Yes, syntactically |
| Extract line and byte ranges | Yes |
| Resolve imported symbols across files | No |
| Infer TypeScript types | No |
| Determine runtime call targets | No |
| Predict regression risk | No |

For example, `service.save()` is recognizable as a call, but the parser does not know which class or implementation `service` refers to. Python-based custom resolution can handle simple cases, while the TypeScript Compiler API can provide richer semantic information through a separate Node.js process if needed. Python can remain the primary engine language.

Do not treat unresolved calls as confirmed edges. Preserve the evidence and resolution status.

## 9. Incremental parsing and error tolerance

Tree-sitter supports updating an existing tree after edits, rather than always parsing from scratch. This can help future repeated analyses of nearby revisions. It requires accurate edit coordinates and an edited old tree passed to the parser.

For the initial ChangeScope implementation, parse complete old and new files independently. This is simpler and easier to validate.

Tree-sitter can also produce a partial tree for invalid source. Check `root_node.has_error` and record incomplete analysis rather than assuming the tree is fully reliable.

## 10. First implementation milestone

Build a small Python script before integrating Git, databases or ML:

- [ ] Parse one JavaScript file and one TypeScript file.
- [ ] Print their syntax trees.
- [ ] Extract function names and source ranges.
- [ ] Extract imports and call expressions.
- [ ] Map a changed line to its enclosing function.
- [ ] Compare two versions of a function and report a body change.

The initial goal is a reliable syntax extraction layer, not a complete semantic analyzer.

## 11. Documentation to read

- [Tree-sitter introduction](https://tree-sitter.github.io/tree-sitter/) — understand the parsing model.
- [Python bindings](https://github.com/tree-sitter/py-tree-sitter) — parser, nodes, traversal and queries.
- [Query syntax](https://tree-sitter.github.io/tree-sitter/using-parsers/queries/1-syntax.html) — structural patterns.
- [JavaScript grammar](https://github.com/tree-sitter/tree-sitter-javascript) — node types and fields.
- [TypeScript grammar](https://github.com/tree-sitter/tree-sitter-typescript) — TypeScript and TSX grammars.

**Scope decision:** Grammar development, parser internals and incremental parsing implementation are deferred. The Python-first architecture is taken from the current project request; the exact semantic-resolution integration remains a design decision. The links and code examples have not been live-verified in this session.

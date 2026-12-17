# TypeScript Compiler — Overview for ChangeScope

## 1. Introduction

The TypeScript compiler (`tsc`) is not merely a transpiler. Its Compiler API provides static analysis infrastructure for understanding JavaScript and TypeScript syntax, symbols, scopes, types and cross-file references without executing the analyzed application.

ChangeScope uses this infrastructure to extract code entities, construct dependency graphs and identify potentially impacted code after a Git change.

## 2. Compiler architecture

```mermaid
flowchart TD
 A[JS / TS source code] --> B[Scanner: tokens]
 B --> C[Parser: AST]
 C --> D[Binder: symbols and scopes]
 D --> E[Type Checker: semantic information]
 E --> F[Transformer]
 F --> G[Emitter: JS and declarations]
 classDef focus fill:#dbeafe,stroke:#2563eb,color:#172554
 class C,D,E focus
```

This is a conceptual pipeline; some compiler operations are lazy or combined.

| Component | Responsibility | ChangeScope priority |
|---|---|---|
| Scanner | Convert characters into tokens | Conceptual |
| Parser | Construct an AST | Essential |
| Binder | Associate declarations with symbols and scopes | Essential |
| Type Checker | Resolve references, types and signatures | Essential |
| Transformer | Transform syntax trees for output | Low |
| Emitter | Generate JavaScript, declarations and source maps | Not required |

## 3. Scanner (Lexical Analysis)

The scanner converts source text into meaningful tokens.

```typescript
const count: number = 10;
```

| Token | SyntaxKind |
|---|---|
| `const` | ConstKeyword |
| `count` | Identifier |
| `:` | ColonToken |
| `number` | NumberKeyword |
| `=` | EqualsToken |
| `10` | NumericLiteral |
| `;` | SemicolonToken |

`ts.SyntaxKind` is an enumeration identifying token and syntax node categories. ChangeScope does not need a custom scanner.

## 4. Parser and Abstract Syntax Tree (AST)

The parser constructs a hierarchical representation of source code according to the language grammar.

```typescript
function add(a: number, b: number): number {
    return a + b;
}
```

```mermaid
flowchart TD
 S[SourceFile] --> F[FunctionDeclaration]
 F --> I[Identifier: add]
 F --> P[Parameter: a]
 F --> Q[Parameter: b]
 F --> T[NumberKeyword: return type]
 F --> B[Block]
 P --> PA[Identifier: a]
 P --> PT[NumberKeyword]
 Q --> QA[Identifier: b]
 Q --> QT[NumberKeyword]
 B --> R[ReturnStatement]
 R --> E[BinaryExpression]
 E --> L[Identifier: a]
 E --> O[PlusToken]
 E --> H[Identifier: b]
```

Simplified AST; not every compiler node is shown.

### Important node types

| SyntaxKind | Meaning |
|---|---|
| SourceFile | Entire source file |
| FunctionDeclaration | Function declaration |
| VariableDeclaration | Variable declaration |
| ClassDeclaration | Class definition |
| MethodDeclaration | Class method |
| ImportDeclaration | Import statement |
| ExportDeclaration | Export list or re-export |
| CallExpression | Function invocation |
| Identifier | Name in source code |
| PropertyAccessExpression | Property access |
| ArrowFunction | Arrow function |
| ReturnStatement | Return statement |

### Creating and traversing an AST

```typescript
import ts from "typescript";

const code = `function add(a: number, b: number) {
    return a + b;
}`;

const sourceFile = ts.createSourceFile(
    "math.ts", code, ts.ScriptTarget.Latest, true
);

function traverse(node: ts.Node, depth = 0) {
    console.log(" ".repeat(depth * 2) + ts.SyntaxKind[node.kind]);
    ts.forEachChild(node, child => {
        traverse(child, depth + 1);
    });
}

traverse(sourceFile);
```

This is depth-first traversal of a tree. `forEachChild` visits structural children; `getChildren()` can expose additional syntax tokens. Use type guards such as `ts.isFunctionDeclaration(node)` to narrow node types safely.

**ChangeScope application:** Extract functions, classes, methods, imports, exports and source locations.

## 5. Binder and Symbol Table

The Binder associates declarations with symbols and establishes scope relationships. The Type Checker uses this information to resolve references.

```typescript
let count = 10;
function calculate() {
    let count = 20;
    return count;
}
console.log(count);
```

```mermaid
flowchart TD
 subgraph G[Outer scope]
 A[Symbol A: count = 10]
 C[console.log count] --> A
 subgraph F[Function scope]
 B[Symbol B: count = 20]
 R[return count] --> B
 end
 end
```

| Term | Meaning |
|---|---|
| Declaration | Code introducing an entity |
| Identifier | Name appearing in source code |
| Symbol | Compiler representation of a named entity |
| Symbol table | Collection of symbols associated with a scope |
| Scope | Region in which a declaration is accessible |
| Shadowing | Inner declaration hides an outer declaration |
| Reference | Usage of a declared entity |

A symbol can correspond to multiple declarations. Do not identify functions solely by their names.

**ChangeScope application:** Distinguish same-name functions and variables and avoid incorrect graph edges. Access binding results through the Type Checker rather than invoking the internal Binder directly.

## 6. Type Checker and Semantic Analysis

The Type Checker understands code meaning beyond syntax.

```typescript
// math.ts
export function add(a: number, b: number) {
    return a + b;
}
// app.ts
import { add } from "./math";
const result = add(10, 20);
```

```mermaid
flowchart TD
 A[app.ts: add call] --> B[Type Checker]
 B --> C[Imported alias symbol]
 C --> D[Original symbol in math.ts]
 D --> E[Function declaration and signature]
```

The AST identifies the call; semantic analysis helps resolve its declaration, parameter types and return type.

| API | Purpose |
|---|---|
| `checker.getSymbolAtLocation(node)` | Obtain a symbol at a node |
| `checker.getAliasedSymbol(symbol)` | Resolve an alias symbol |
| `checker.getTypeAtLocation(node)` | Obtain the inferred type |
| `checker.getResolvedSignature(call)` | Resolve a call signature |
| `symbol.getDeclarations()` | Obtain associated declarations |
| `checker.typeToString(type)` | Convert a type to readable text |
| `checker.getExportsOfModule(symbol)` | Retrieve module exports |

Only call `getAliasedSymbol` for symbols with `ts.SymbolFlags.Alias`. Handle missing symbols and declarations explicitly. A resolved signature does not necessarily identify the actual runtime implementation.

## 7. SourceFile, Program and CompilerHost

```mermaid
flowchart TD
 H[CompilerHost: filesystem abstraction] --> P[Program: compilation context]
 P --> A[SourceFile: app.ts]
 P --> B[SourceFile: service.ts]
 P --> C[SourceFile: utils.ts]
 P --> T[Type Checker]
```

- **SourceFile:** A single parsed file containing source text, AST and source positions.
- **Program:** Compilation context containing root files, resolved dependencies and compiler options.
- **CompilerHost:** Interface through which the compiler reads files and interacts with the filesystem.

```typescript
const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.NodeNext,
    allowJs: true,
    noEmit: true
};
const host = ts.createCompilerHost(options);
const program = ts.createProgram(["src/app.ts", "src/math.ts"], options, host);
const files = program.getSourceFiles();
const checker = program.getTypeChecker();
```

Use the default host for locally checked-out Git snapshots. A custom host can later support virtual snapshots. `getSourceFiles()` also includes library and dependency declarations, so filter graph entities to the repository scope.

## 8. Module Resolution

Module resolution determines which module an import refers to.

```mermaid
flowchart LR
 A[Relative import] --> B[Local source file]
 C[Package import] --> D[Package exports or declarations]
 E[Path alias] --> F[Configured source path]
```

Examples: `./auth`, `express`, `@/models/user`.

Resolution depends on `tsconfig.json`, `package.json`, package exports/imports, path aliases, dependencies, CommonJS/ESM and the configured resolution strategy.

Important APIs: `ts.resolveModuleName`, `ts.readConfigFile`, `ts.parseJsonConfigFileContent`.

For real repositories, load their compiler configuration instead of hardcoding one universal configuration. Missing dependencies and unsupported configurations can reduce resolution coverage. Do not execute untrusted repository scripts to obtain dependencies.

## 9. Syntactic vs Semantic Analysis

| Property | Syntactic | Semantic |
|---|---|---|
| Focus | Structure | Meaning |
| Representation | AST | Symbols and types |
| Component | Parser | Binder and Type Checker |
| Function declaration extraction | Yes | Yes |
| Cross-file reference resolution | Not by itself | Often possible |
| Type inference | No | Yes |

AST extraction alone is insufficient for accurate cross-file dependency analysis.

## 10. Tree-sitter vs TypeScript Compiler API

| Feature | Tree-sitter | TypeScript Compiler API |
|---|---|---|
| Syntax trees | Yes | Yes |
| Error-tolerant parsing | Yes | Yes |
| Incremental analysis | Incremental parsing | Incremental compiler APIs |
| Language support | Many languages | JS/TS family |
| Type inference | Not built in | Yes |
| Symbol resolution | Not built in | Yes |
| Module resolution | Not built in | Yes |

**Proposed simplification:** Start the JS/TS-only prototype with the TypeScript Compiler API alone. Introduce Tree-sitter if a concrete requirement justifies maintaining two parsing systems. This is not a change to the finalized architecture without team approval.

## 11. ChangeScope analysis pipeline

```mermaid
flowchart TD
 A[Git repository snapshot] --> B[Discover JS/TS files and configuration]
 B --> C[Create TypeScript Program]
 C --> D[Traverse AST and extract entities]
 D --> E[Resolve symbols and calls]
 E --> F[Build dependency graph]
 G[Git diff] --> H[Map changed lines to entities]
 F --> I[Impact analyzer]
 H --> I
 I --> J[Reverse BFS or DFS and impact report]
```

The compiler provides syntax and semantic information. ChangeScope must construct its own graph, map changes and implement impact propagation. For deleted or renamed entities, consider both base and target snapshots. The compiler does not directly provide a complete application call graph or regression risk prediction.

## 12. Limitations

```typescript
const handler = handlers[req.params.action];
handler();
```

The runtime target may depend on external input. Dynamic imports, reflection, dependency injection, higher-order functions, missing dependencies and computed property names can also complicate static analysis.

Record unresolved or ambiguous references explicitly. A reachable dependency indicates potential impact, not a confirmed regression. Do not claim complete analysis coverage.

## 13. Preparation roadmap

Estimated preparation: 8–12 focused hours, depending on prior familiarity.

- [ ] Compiler architecture — 30 min
- [ ] SyntaxKind and AST nodes — 45 min
- [ ] SourceFile creation and AST traversal — 1 hour
- [ ] Extract functions, classes and imports — 1 hour
- [ ] Program and CompilerHost — 1 hour
- [ ] Symbols, declarations and scopes — 1 hour
- [ ] Type Checker and symbol resolution — 2 hours
- [ ] Module resolution and tsconfig — 1 hour
- [ ] Cross-file call graph prototype — 2 hours

## 14. First practical milestone

Build a standalone prototype inside `packages/core` before integrating Git, databases or APIs.

```typescript
// a.ts
export function greet() {
    return "Hello";
}
// b.ts
import { greet } from "./a";
export function welcome() {
    return greet();
}
```

Expected output:

```json
{
  "nodes": [
    { "id": "a.ts::greet", "type": "function" },
    { "id": "b.ts::welcome", "type": "function" }
  ],
  "edges": [
    { "source": "b.ts::welcome", "target": "a.ts::greet", "type": "CALLS" }
  ]
}
```

```mermaid
flowchart LR
 B[b.ts: welcome] -->|CALLS| A[a.ts: greet]
 A -. Potential impact .-> B
```

If `greet` changes, reverse traversal identifies `welcome` as potentially impacted. These IDs are simplified; production identifiers must distinguish nested declarations, methods, overloads and same-name symbols.

## 15. Documentation

| Resource | Purpose |
|---|---|
| [TypeScript Compiler Notes](https://github.com/microsoft/TypeScript-Compiler-Notes) | Internal architecture |
| [Using the Compiler API](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API) | AST traversal, Program and Type Checker |
| [TypeScript AST Viewer](https://ts-ast-viewer.com/) | Interactive AST exploration |
| [Binder Notes](https://github.com/microsoft/TypeScript-Compiler-Notes/blob/main/codebase/src/compiler/binder.md) | Symbols and scopes |
| [Module Reference](https://www.typescriptlang.org/docs/handbook/modules/reference.html) | Module resolution |
| [Compiler Source Code](https://github.com/microsoft/TypeScript/tree/main/src/compiler) | Optional implementation reference |

## Summary

Focus on AST generation, traversal, symbol resolution, module resolution and cross-file dependency extraction. You do not need to build a compiler or study its complete implementation. The next topics are AST generation and traversal in depth, followed by symbol resolution.

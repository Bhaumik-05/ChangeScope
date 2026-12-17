# Static Code Analysis (SCA)

## 1. Introduction

Static code analysis examines source code without executing the application. It identifies program structure, dependencies, potential defects and security vulnerabilities. Security-focused static analysis is commonly called Static Application Security Testing (SAST). It can be used during implementation, code review and CI/CD, not only at one lifecycle stage.

For ChangeScope, the primary purpose is change impact analysis and regression risk assessment, rather than vulnerability detection.

| Static analysis | Dynamic analysis |
|---|---|
| Examines code without execution | Observes a running program |
| Infers possible behaviour | Observes behaviour for tested inputs |
| Examples: ESLint, Semgrep | Examples: Valgrind, OWASP ZAP |

## 2. Conceptual pipeline

```mermaid
flowchart TD
 A[Source code] --> B[Lexical analysis]
 B --> C[Syntax analysis and AST]
 C --> D[Semantic analysis]
 D --> E[Dependency and flow analysis]
 E --> F[Findings and impact report]
```

### 2.1 Lexical analysis

A lexer (scanner/tokenizer) converts characters into meaningful tokens.

```javascript
const age = 20;
```

| Token | Type |
|---|---|
| const | Keyword |
| age | Identifier |
| = | Assignment operator |
| 20 | Numeric literal |
| ; | Punctuation |

A parser library handles tokenization internally; ChangeScope does not need a custom lexer.

### 2.2 Syntax analysis and Abstract Syntax Tree (AST)

A parser organizes tokens according to language grammar. An AST represents the syntactic structure of a program. It exposes functions, variables, classes, imports, exports and calls for programmatic traversal.

```javascript
const result = a + b;
```

```mermaid
flowchart TD
 A[VariableDeclaration] --> B[VariableDeclarator]
 B --> C[Identifier: result]
 B --> D[BinaryExpression: plus]
 D --> E[Identifier: a]
 D --> F[Identifier: b]
```

This is a simplified ESTree-style AST; actual node names vary by parser. Tree-sitter produces a concrete syntax tree that can be traversed to extract relevant entities.

### 2.3 Basic blocks

A basic block is a maximal sequence of consecutive instructions with one entry point and no internal control-flow branches. Control transfers at the end. For a simplified model, consecutive assignments form one block; conditional branches create additional blocks.

```javascript
let a = 10;
if (a > 5) {
    console.log('Greater');
} else {
    console.log('Smaller');
}
console.log('Done');
```

```mermaid
flowchart TD
 A[Block 1: assign a and evaluate condition] -->|True| B[Block 2: Greater]
 A -->|False| C[Block 3: Smaller]
 B --> D[Block 4: Done]
 C --> D
```

### 2.4 Control Flow Analysis and Control Flow Graph (CFG)

Control flow analysis determines possible execution orders. A CFG is a directed graph whose nodes are basic blocks and edges are possible control transfers. Entry and exit nodes mark the beginning and end. A control flow path is a sequence of connected nodes; not every syntactically possible path is feasible at runtime.

```javascript
let i = 0;
while (i < 3) {
    i++;
}
console.log(i);
```

```mermaid
flowchart TD
 E[Entry] --> A[i = 0]
 A --> B{i less than 3?}
 B -->|True| C[i++]
 C --> B
 B -->|False| D[Print i]
 D --> F[Exit]
```

Uses: unreachable code detection, complexity estimation and reasoning about execution paths. A full CFG is optional for the initial ChangeScope engine.

### 2.5 Data Flow Analysis (DFA)

Data flow analysis infers how values and definitions propagate through a program without executing it. It can determine reaching definitions, variable uses, liveness and possible dependencies. Control flow concerns execution order; data flow concerns information propagation.

```javascript
let price = 100;
let quantity = 2;
let total = price * quantity;
let tax = total * 0.18;
let finalAmount = total + tax;
```

```mermaid
flowchart TD
 P[price] --> T[total]
 Q[quantity] --> T
 T --> X[tax]
 T --> F[finalAmount]
 X --> F
```

Changing price may affect total, tax and finalAmount. This illustrates data dependencies, not a complete data flow analysis algorithm. Whole-program data flow is more complex than function dependency traversal.

### 2.6 Taint analysis

A specialized form of data flow analysis that tracks untrusted input to sensitive operations.

| Term | Meaning |
|---|---|
| Source | Origin of untrusted input |
| Tainted data | Potentially attacker-controlled value |
| Propagation | Movement of tainted values |
| Sanitizer | Context-specific safety transformation |
| Sink | Security-sensitive operation |

```javascript
const username = req.query.username;
const query = "SELECT * FROM users WHERE name = '" + username + "'";
db.query(query);
```

```mermaid
flowchart TD
 A[Source: HTTP query parameter] --> B[Tainted username]
 B --> C[SQL string concatenation]
 C --> D[Sink: database query]
 D --> E[Potential SQL injection]
```

Safer PostgreSQL client example:

```javascript
const username = req.query.username;
db.query('SELECT * FROM users WHERE name = $1', [username]);
```

Parameterization separates SQL syntax from input values; it does not make the input universally trusted. Full taint analysis is outside the recommended initial ChangeScope scope.

## 3. Strengths and weaknesses

| Strength | Explanation |
|---|---|
| Scalability | Automated analysis across many files and repeated commits |
| Early feedback | Detect potential issues before deployment |
| Repeatability | Run in CI/CD or during code review |
| Structural visibility | Inspect dependencies and even code not exercised by tests |

| Weakness | Explanation |
|---|---|
| False positives | Reports a possible issue that is not real |
| False negatives | Misses a real issue |
| Runtime uncertainty | Cannot generally know actual inputs, configuration or dynamic dispatch targets |
| External components | Missing source or type information limits resolution |
| Build requirements | Some analyzers need dependencies and project configuration; syntax-only tools may not |
| Business logic | Authorization and other domain-specific errors can be difficult to infer |

## 4. False positives and false negatives

A false positive is a warning for an issue that does not exist. A false negative is a real issue that the analyzer misses.

| Actual condition | Analyzer reports issue | Analyzer reports no issue |
|---|---|---|
| Issue exists | True positive (TP) | False negative (FN) |
| No issue exists | False positive (FP) | True negative (TN) |

Precision = TP / (TP + FP). Recall = TP / (TP + FN). These are useful evaluation metrics when labelled ground truth is available.

ChangeScope example: a function is reachable through the dependency graph but its behaviour is unaffected by the change (possible false positive if labelled as an actual regression). A dynamically resolved call that is missed can produce a false negative. Reachability is evidence of potential impact, not proof of a regression.

## 5. Tool selection criteria

- Language support: JavaScript and TypeScript, including module systems.
- Analysis capability: syntax, symbols, imports, calls, types, security rules as required.
- Build requirements: whether dependencies or compiler configuration must be available.
- Input format: source code versus binaries; ChangeScope targets source code.
- Integration: programmatic APIs, CLI, IDE and CI/CD compatibility.
- Licensing: cost, redistribution and usage restrictions.
- OOP support: classes, methods, inheritance and method resolution.
- Accuracy: unresolved references, false positives and false negatives.

## 6. Application to ChangeScope

### Dependency graph versus CFG versus AST

| Representation | Nodes | Edges | Purpose |
|---|---|---|---|
| AST | Syntax constructs | Parent-child | Understand code structure |
| CFG | Basic blocks | Control transfers | Understand execution paths |
| Data dependency graph | Definitions or computations | Data dependencies | Understand value propagation |
| Call graph | Functions or methods | Calls | Understand function relationships |
| Module dependency graph | Files or modules | Imports/dependencies | Understand file relationships |

Example: a controller calls a service, which calls a repository. Edges point from dependent to dependency.

```mermaid
flowchart LR
 C[Controller] --> S[Service]
 S --> R[Repository: changed]
 style R fill:#fca5a5,color:#111
```

If Repository changes, reverse traversal finds Service (direct impact) and Controller (transitive impact). Use a visited set to handle cycles. BFS provides minimum dependency-hop distance in an unweighted graph. This predicts potential impact, not confirmed failure.

### Recommended implementation order

| Topic | Priority | Reason |
|---|---|---|
| Static analysis fundamentals | Essential | Understand limitations |
| Lexical and syntax analysis | Essential concept | Understand parser output |
| AST traversal | Essential | Extract code entities |
| Semantic analysis and symbol resolution | Essential | Resolve actual referenced declarations |
| Module and call graphs | Essential | Model dependencies |
| Git diff and change mapping | Essential | Identify changed entities |
| Reverse graph traversal | Essential | Identify potentially affected entities |
| CFG and full data flow | Later | Advanced precision and complexity |
| Taint analysis | Outside initial scope | Security-focused analysis |

The TypeScript Compiler API can provide syntax trees and semantic information through Program and TypeChecker. Tree-sitter can support syntax extraction. A syntax tree alone does not resolve cross-file symbols. Dynamic imports, reflection, missing dependencies and JavaScript dynamic dispatch may remain unresolved; report uncertainty explicitly.

## 7. Further reading

- [OWASP Static Code Analysis](https://owasp.org/www-community/controls/Static_Code_Analysis) — source topic and security perspective.
- [Tree-sitter documentation](https://tree-sitter.github.io/tree-sitter/) — parsing and syntax tree traversal.
- [TypeScript Compiler API](https://github.com/microsoft/TypeScript/wiki/Using-the-Compiler-API) — program creation, AST and type checking.
- [ESTree specification](https://github.com/estree/estree) — JavaScript AST node conventions.
- [CodeQL JavaScript and TypeScript data flow](https://codeql.github.com/docs/codeql-language-guides/analyzing-data-flow-in-javascript-and-typescript/) — advanced data flow and taint analysis.

## 8. Key takeaway

Static analysis is the umbrella technique; ASTs, semantic resolution and dependency graphs are the key foundations for ChangeScope. CFG and data flow analysis are related but distinct techniques. A complete security analyzer is not required for dependency-based change impact analysis.

These notes adapt the supplied security-focused material to JavaScript/TypeScript and add project-specific examples. Diagrams are simplified conceptual models. The historical defense-standard claim is not independently verified and is not needed for the project.
